<template>
  <view class="supplement-order-detail">
    <view class="header">
      <view class="status-bar" :style="{ height: statusBarHeight + 'px' }"></view>
      <view class="nav-bar">
        <view class="back-btn" @tap="goBack">
          <text class="back-icon">←</text>
        </view>
        <text class="header-title">补剂订单详情</text>
        <view class="header-actions"></view>
      </view>
    </view>

    <view class="header-placeholder" :style="{ height: statusBarHeight + 88 + 'px' }"></view>

    <view v-if="loading && !order" class="state-block">
      <text class="state-text">加载中…</text>
    </view>

    <view v-else-if="!order" class="state-block">
      <text class="state-text">订单不存在或已被删除</text>
    </view>

    <template v-else>
      <!-- 订单概况 -->
      <view class="card">
        <view class="card-head">
          <text class="order-no">{{ order.orderNo }}</text>
          <view class="status-tags">
            <text class="status-tag" :class="statusClass(order.status)">
              {{ statusText(order.status) }}
            </text>
            <!-- 新售后不改订单状态：有未完结售后时单独挂「售后中/退款中」 -->
            <text v-if="openAftersaleLabel" class="status-tag status-tag--warn">
              {{ openAftersaleLabel }}
            </text>
            <text
              v-if="order.refundStatus === 'SUCCESS'"
              class="status-tag status-tag--done"
            >已退款</text>
          </view>
        </view>
        <view class="info-row">
          <text class="info-label">顾客</text>
          <text class="info-value">
            {{ order.receiverName || '—' }}<text v-if="order.receiverPhone"> · {{ order.receiverPhone }}</text>
          </text>
        </view>
        <view class="info-row">
          <text class="info-label">地址</text>
          <text class="info-value">{{ fullAddress }}</text>
        </view>
        <view v-if="order.remark" class="info-row">
          <text class="info-label">备注</text>
          <text class="info-value">{{ order.remark }}</text>
        </view>
        <view class="info-row">
          <text class="info-label">下单</text>
          <text class="info-value">{{ formatTime(order.createdAt) }}</text>
        </view>
        <view v-if="order.trackingNumber" class="info-row">
          <text class="info-label">快递</text>
          <text class="info-value">{{ order.trackingNumber }}</text>
        </view>
        <!-- 旧的售后字段：新售后单已经有了独立的「售后记录」区块，
             两边都在就不再重复显示一遍 -->
        <view
          v-if="order.aftersaleReason && !(order.aftersaleCases || []).length"
          class="info-row"
        >
          <text class="info-label">售后</text>
          <text class="info-value info-value--warn">
            {{ order.aftersaleType === 'REFUND' ? '退款' : '重做' }} · {{ order.aftersaleReason }}
          </text>
        </view>
      </view>

      <!-- 售后记录（2026-10-30）：补剂售后从工作台收口到订单中心后，
           这里是员工看「这单提过几次售后、到哪一步、为什么」的地方。
           一单可能有好几条（比如先被驳回、后来又退款），按时间倒序全列出来。 -->
      <view v-if="(order.aftersaleCases || []).length" class="card">
        <view class="section-head">
          <text class="section-title">售后记录</text>
          <text class="section-sub">
            {{ (order.aftersaleCases || []).length }} 条
          </text>
        </view>

        <view
          v-for="record in order.aftersaleCases || []"
          :key="record.id"
          class="aftersale-row"
        >
          <view class="aftersale-head">
            <text class="aftersale-no">{{ record.caseNo }}</text>
            <text class="aftersale-status" :class="aftersaleTone(record.status)">
              {{ aftersaleStatusText(record.status) }}
            </text>
          </view>
          <view class="info-row">
            <text class="info-label">诉求</text>
            <text class="info-value">{{ aftersaleTypeText(record.requestType) }}</text>
          </view>
          <view class="info-row">
            <text class="info-label">原因</text>
            <text class="info-value">{{ record.requestedReason || '—' }}</text>
          </view>
          <view v-if="record.reshipOrderNo" class="info-row">
            <text class="info-label">补发单</text>
            <text class="info-value">{{ record.reshipOrderNo }}</text>
          </view>
          <view class="info-row">
            <text class="info-label">申请</text>
            <text class="info-value">{{ formatTime(record.createdAt) }}</text>
          </view>

          <!-- 只有管理员能处理；员工角色看不到这一排按钮 -->
          <view v-if="canResolve(record)" class="aftersale-actions">
            <view
              v-if="record.requestType === 'REFUND'"
              class="mini-btn primary"
              @tap="openResolve(record, 'REFUND')"
            >同意退款</view>
            <view
              v-else-if="record.requestType === 'RESHIP'"
              class="mini-btn primary"
              @tap="openResolve(record, 'RESHIP')"
            >同意补发</view>
            <view
              v-else
              class="mini-btn primary"
              @tap="openResolve(record, 'REGISTER_ONLY')"
            >仅登记完成</view>
            <view class="mini-btn" @tap="openResolve(record, 'REJECT')">
              驳回
            </view>
          </view>
        </view>
      </view>

      <!-- 补剂已更换、需重新打印标签的提醒 -->
      <view
        v-if="canShip && (order.unprintedAdjustedBags || 0) > 0"
        class="card adjusted-reprint-banner"
        @tap="goToLabels"
      >
        <text class="adjusted-reprint-text">
          补剂已调整，有 {{ order.unprintedAdjustedBags }} 张新标签待打印 →
        </text>
      </view>

      <!-- 补剂清单 -->
      <view class="card">
        <view class="section-head">
          <text class="section-title">补剂清单</text>
          <view class="section-head-right">
            <text class="section-sub">
              {{ (order.items || []).length }} 种 · 共 {{ order.bagCount }} 袋<text
                v-if="order.portionMultiplier > 1"
              >（{{ order.portionMultiplier }} 套）</text>
            </text>
            <text
              v-if="canSplitSets"
              class="split-sets-btn"
              @tap="openSplitSetsPicker"
            >
              拆分为多套
            </text>
          </view>
        </view>

        <view v-for="item in order.items || []" :key="item.id" class="item-row">
          <view class="item-main">
            <view class="item-head-line">
              <text class="item-name">{{ displayItemName(item) }}</text>
              <text v-if="draftAdjustments[item.id]" class="item-badge item-badge--draft">
                待保存
              </text>
              <text v-else-if="item.adjustedAt" class="item-badge item-badge--adjusted">
                已调整
              </text>
            </view>
            <text class="item-spec">
              每袋 {{ formatAmount(displayItemAmount(item)) }}{{ displayItemUnit(item) }} · 共 {{ item.bags }} 袋
            </text>
            <text v-if="displayItemSource(item)" class="item-source">
              {{ displayItemSource(item) }}
            </text>
            <text v-if="draftAdjustments[item.id]" class="item-orig-hint">
              调整前：{{ item.name }}（每袋 {{ formatAmount(item.packedAmount) }}{{ item.unit }}）
            </text>
            <text v-else-if="item.originalItem" class="item-orig-hint">
              原下单：{{ item.originalItem.name }}（每袋 {{ formatAmount(item.originalItem.packedAmount) }}{{ item.originalItem.unit }}）
            </text>
          </view>
          <view v-if="canAdjustItems" class="item-action">
            <text class="replace-btn" @tap="openReplaceDrawer(item)">
              {{ draftAdjustments[item.id] ? '重选' : '更换' }}
            </text>
          </view>
        </view>
      </view>

      <!-- 实时费用预览卡片（暂存了补剂调整时出现） -->
      <view v-if="hasDraftAdjustments" class="card preview-card">
        <view class="section-head">
          <text class="section-title">本次调整预览（未保存）</text>
          <text class="section-sub">{{ draftCount }} 项变动</text>
        </view>

        <view v-if="previewLoading" class="preview-loading">
          <text>正在实时计算新费用…</text>
        </view>

        <template v-else-if="adjustmentPreview">
          <view class="fee-row">
            <text class="fee-label">{{ adjustmentPreview.isPaid ? '原实付总额' : '原应付总额' }}</text>
            <text class="fee-val">¥{{ money(adjustmentPreview.originalAmountTotal) }}</text>
          </view>
          <view class="fee-row">
            <text class="fee-label">调整后总额</text>
            <text class="fee-val">¥{{ money(adjustmentPreview.adjustedAmountTotal) }}</text>
          </view>
          <view v-if="adjustmentPreview.isPaid && adjustmentPreview.priceDiffRefundAmount > 0" class="fee-row fee-row--refund">
            <text class="fee-label">发货后自动退差</text>
            <text class="fee-val">-¥{{ money(adjustmentPreview.priceDiffRefundAmount) }}</text>
          </view>
          <view v-else-if="adjustmentPreview.isPaid && adjustmentPreview.priceDiffSubsidyAmount > 0" class="fee-row fee-row--subsidy">
            <text class="fee-label">本店承担差价（无需补款）</text>
            <text class="fee-val">¥{{ money(adjustmentPreview.priceDiffSubsidyAmount) }}</text>
          </view>
          <view v-else class="fee-row">
            <text class="fee-label">费用变化</text>
            <text class="fee-val">{{ adjustmentPreview.isPaid ? '无差价' : '按新金额收款' }}</text>
          </view>
        </template>

        <text class="form-label">补剂调整说明（发货后随站内信告知顾客，选填）</text>
        <textarea
          v-model="draftAdjustmentNote"
          class="form-textarea"
          placeholder="例如：为您换为更适配的剂型与规格"
          maxlength="500"
        />
        <view class="quick-note-chips">
          <text
            v-for="phrase in QUICK_ADJUST_NOTES"
            :key="phrase"
            class="quick-note-chip"
            @tap="draftAdjustmentNote = phrase"
          >
            {{ phrase }}
          </text>
        </view>

        <view class="preview-actions">
          <button class="secondary-btn preview-btn" :disabled="savingAdjustment" @tap="discardDraftAdjustments">
            放弃修改
          </button>
          <button class="primary-btn preview-btn" :disabled="savingAdjustment || previewLoading" @tap="submitAdjustment">
            {{ savingAdjustment ? '保存中…' : '确认保存调整' }}
          </button>
        </view>
      </view>

      <!-- 补剂调整说明独立录入/查看入口（仅管理员可编辑，未发货前随时可补充修改） -->
      <view v-if="(isAdminUser && canAdjustItems) || order.adjustmentNote" class="card">
        <view class="section-head">
          <text class="section-title">补剂调整说明</text>
          <text v-if="isAdminUser && canAdjustItems" class="edit-note-link" @tap="openNoteEditor">
            {{ order.adjustmentNote ? '修改说明' : '录入说明' }}
          </text>
        </view>
        <text v-if="order.adjustmentNote" class="note-content">{{ order.adjustmentNote }}</text>
        <text v-else class="note-empty">暂未录入调整说明（发货后将与调整明细一起通过站内信发送给顾客）</text>
      </view>

      <!-- 调品差价与退差状态（仅管理员可见；已取消且尚未触发退差的订单不展示过期提示） -->
      <view
        v-if="
          isAdminUser &&
            ((order.priceDiffRefundAmount || 0) > 0 || (order.priceDiffSubsidyAmount || 0) > 0) &&
            !(order.status === 'CANCELLED' && order.priceDiffRefundStatus === 'PENDING_SHIP')
        "
        class="card"
      >
        <view class="section-head">
          <text class="section-title">调品差价结算</text>
          <text class="diff-status-tag" :class="priceDiffToneClass">
            {{ priceDiffStatusLabel }}
          </text>
        </view>
        <view class="info-row">
          <text class="info-label">原实付</text>
          <text class="info-value">¥{{ money(order.amountTotal) }}</text>
        </view>
        <view v-if="order.adjustedAmountTotal !== null && order.adjustedAmountTotal !== undefined" class="info-row">
          <text class="info-label">调整后</text>
          <text class="info-value">¥{{ money(order.adjustedAmountTotal) }}</text>
        </view>
        <view v-if="(order.priceDiffRefundAmount || 0) > 0" class="info-row">
          <text class="info-label">应退差价</text>
          <text class="info-value info-value--refund">¥{{ money(order.priceDiffRefundAmount) }}</text>
        </view>
        <view v-if="(order.priceDiffSubsidyAmount || 0) > 0" class="info-row">
          <text class="info-label">本店承担</text>
          <text class="info-value">¥{{ money(order.priceDiffSubsidyAmount) }}（顾客无需补款）</text>
        </view>
        <view v-if="order.priceDiffRefundError" class="info-row">
          <text class="info-label">失败原因</text>
          <text class="info-value info-value--warn">{{ order.priceDiffRefundError }}</text>
        </view>

        <view v-if="order.priceDiffRefundStatus === 'FAILED'" class="diff-actions">
          <button class="primary-btn" :disabled="submitting" @tap="handleRetryPriceDiffRefund">
            {{ submitting ? '提交中…' : '立即重试微信退差' }}
          </button>
        </view>
        <view v-else-if="order.priceDiffRefundStatus === 'OFFLINE_PENDING'" class="diff-actions">
          <button class="primary-btn" :disabled="submitting" @tap="openOfflinePriceDiffDrawer">
            登记线下退差 ¥{{ money(order.priceDiffRefundAmount) }}
          </button>
        </view>
      </view>

      <!-- 预计发货日：员工只读，排期由管理员操作 -->
      <view v-if="canShip" class="card">
        <view class="section-head">
          <text class="section-title">预计发货日</text>
          <text class="section-sub">{{ order.packingDate || '待管理员排期' }}</text>
        </view>
      </view>

      <!-- 退款处理中硬锁提示 -->
      <view v-if="isRefundProcessing" class="card refund-processing-banner">
        <text class="refund-processing-text">退款处理中 · 到账后自动取消（期间禁止发货）</text>
      </view>

      <!-- 操作 -->
      <view class="action-bar">
        <button
          v-if="isAdminUser && order.status === 'PENDING_PAYMENT'"
          class="primary-btn"
          :disabled="submitting"
          @tap="openConfirmPaymentDrawer"
        >
          确认收款
        </button>

        <button
          v-if="canShip"
          class="primary-btn"
          @tap="goToLabels"
        >
          {{
            (order.unprintedAdjustedBags || 0) > 0
              ? `补打新标签（${order.unprintedAdjustedBags} 张）`
              : `打印标签（${order.bagCount} 张）`
          }}
        </button>

        <button
          v-if="canShip"
          class="primary-btn"
          :disabled="submitting || isRefundProcessing"
          @tap="handleShip"
        >
          {{ isRefundProcessing ? '退款处理中禁止发货' : '发货' }}
        </button>

        <button
          v-if="order.status === 'SHIPPED'"
          class="secondary-btn"
          @tap="goToLabels"
        >
          重新打印标签
        </button>

        <button
          v-if="isAdminUser && canAdminCancel && !isRefundProcessing"
          class="danger-cancel-btn"
          :disabled="submitting"
          @tap="openCancelDrawer"
        >
          {{ cancelButtonLabel }}
        </button>

        <view
          v-if="isAdminUser && !canAdminCancel && cancelLockNotice"
          class="lock-notice-box"
        >
          <text class="lock-notice-text">{{ cancelLockNotice }}</text>
        </view>
      </view>
    </template>

    <!-- 线下确认收款抽屉（2026-12-15 4A：选择线下收款渠道与收款账户） -->
    <view v-if="confirmPayVisible" class="modal-mask" @tap="closeConfirmPaymentDrawer">
      <view class="modal-panel" @tap.stop>
        <view class="modal-title">确认线下收款</view>
        <text class="form-label">收款渠道</text>
        <view class="channel-chips">
          <text
            v-for="opt in OFFLINE_PAY_CHANNEL_OPTIONS"
            :key="opt.value"
            class="channel-chip"
            :class="{ 'channel-chip--on': confirmPayMethod === opt.value }"
            @tap="selectConfirmPayMethod(opt.value)"
          >
            {{ opt.label }}
          </text>
        </view>
        <text class="form-label">收款账户</text>
        <AccountPicker v-model="confirmPayAccount" />
        <text class="form-label">流水号 / 备注（选填）</text>
        <input
          v-model="confirmPayTxId"
          class="form-input"
          placeholder="可留空"
          :maxlength="64"
        />
        <button class="primary-btn" :disabled="submitting" @tap="submitConfirmPayment">
          {{ submitting ? '提交中…' : '确认收款' }}
        </button>
        <button class="secondary-btn" :disabled="submitting" @tap="closeConfirmPaymentDrawer">
          取消
        </button>
      </view>
    </view>

    <!-- 统一防误操作取消订单抽屉 -->
    <AdminCancelOrderDrawer
      v-if="order"
      :visible="cancelDrawerVisible"
      :preview="cancelPreview"
      :order-meta="cancelOrderMeta"
      :submitting="submitting"
      @close="cancelDrawerVisible = false"
      @confirm="submitCancelOrder"
    />

    <!-- 发货抽屉（2026-11-11）：和鲜食单、订单中心共用同一份组件，
         补剂只是接口与地址来源不同，表单和存根核对完全一致 -->
    <StaffShipDrawer
      v-if="order"
      :visible="shipVisible"
      :order-id="order.id"
      :customer-name="order.receiverName"
      :customer-phone="order.receiverPhone"
      :dog-summary="order.dogName || ''"
      :address="shipAddress"
      :initial-tracking-number="order.trackingNumber || ''"
      :initial-actual-shipping-fee="null"
      :initial-carrier-code="order.carrierCode || ''"
      kind="supplement"
      :address-revision="shipAddressRevision"
      allow-address-fix
      @close="shipVisible = false"
      @shipped="onShipped"
      @fix-address="openAddressEditor"
    />

    <!-- 代改收货地址（2026-11-10）：补剂单原先只能看不能改，硬锁下这是唯一出路 -->
    <view v-if="addressVisible" class="modal-mask" @tap="closeAddressEditor">
      <view class="modal-panel" @tap.stop>
        <view class="modal-title">改收货地址</view>

        <text class="form-label">收件人</text>
        <input v-model="addressForm.recipientName" class="form-input" :maxlength="50" />

        <text class="form-label">手机号</text>
        <input v-model="addressForm.phone" class="form-input" :maxlength="30" />

        <text class="form-label">省 / 市 / 区</text>
        <view class="region-row">
          <input v-model="addressForm.province" class="form-input region-input" placeholder="省" :maxlength="50" />
          <input v-model="addressForm.city" class="form-input region-input" placeholder="市" :maxlength="50" />
          <input v-model="addressForm.district" class="form-input region-input" placeholder="区/县" :maxlength="50" />
        </view>

        <text class="form-label">详细地址</text>
        <input v-model="addressForm.detail" class="form-input" :maxlength="120" />

        <text class="form-label">修改原因（必填）</text>
        <input
          v-model="addressForm.reason"
          class="form-input"
          placeholder="例如：顾客微信说搬家了"
          :maxlength="200"
        />

        <text class="ship-hint">
          只改未发货的单。改完地址后，之前那张存根的核对结果会作废，需要重新上传存根。
        </text>

        <button class="primary-btn" :disabled="savingAddress" @tap="saveAddressEditor">
          {{ savingAddress ? '保存中…' : '保存并重新核存根' }}
        </button>
        <button class="secondary-btn" :disabled="savingAddress" @tap="closeAddressEditor">取消</button>
      </view>
    </view>

    <!-- 售后处理弹窗（仅管理员；员工角色不显示入口） -->
    <view v-if="resolveVisible" class="modal-mask" @tap="closeResolve">
      <view class="modal-panel" @tap.stop>
        <view class="modal-title">处理售后</view>

        <view class="resolve-summary">
          <text>售后单 {{ resolveCase?.caseNo || '—' }}</text>
          <text>诉求：{{ resolveCase ? aftersaleTypeText(resolveCase.requestType) : '—' }}</text>
          <text>原因：{{ resolveCase?.requestedReason || '—' }}</text>
        </view>

        <block v-if="resolveAction === 'REFUND'">
          <text class="form-label">退款金额（元）</text>
          <input
            v-model="resolveAmount"
            class="form-input"
            type="digit"
            placeholder="不填 = 按申请金额全额退款"
            :maxlength="10"
          />
          <text class="form-hint">未发货订单只支持全额退款；发货后可部分退款。</text>
        </block>

        <text class="form-label">
          {{ resolveAction === 'REJECT' ? '驳回原因（必填）' : '处理备注（选填）' }}
        </text>
        <textarea
          v-model="resolveNote"
          class="form-textarea"
          :placeholder="resolveAction === 'REJECT' ? '请填写驳回原因' : '选填'"
          maxlength="500"
        />

        <button class="primary-btn" :disabled="resolving" @tap="submitResolve">
          {{ resolving ? '提交中…' : resolveConfirmLabel }}
        </button>
        <button class="secondary-btn" :disabled="resolving" @tap="closeResolve">取消</button>
      </view>
    </view>

    <!-- 更换补剂候选抽屉（仅管理员） -->
    <view v-if="replaceDrawerVisible" class="modal-mask" @tap="closeReplaceDrawer">
      <view class="modal-panel replace-modal" @tap.stop>
        <view class="modal-title">更换补剂</view>
        <view v-if="replaceTargetItem" class="replace-current-box">
          <text class="replace-current-label">当前补剂</text>
          <text class="replace-current-name">{{ replaceTargetItem.name }}</text>
          <text class="replace-current-sub">
            每袋 {{ formatAmount(replaceTargetItem.packedAmount) }}{{ replaceTargetItem.unit }}
            <text v-if="replaceTargetItem.brand || replaceTargetItem.productModel">
              · {{ [replaceTargetItem.brand, replaceTargetItem.productModel].filter(Boolean).join(' · ') }}
            </text>
          </text>
        </view>

        <view class="replace-tabs">
          <text
            class="replace-tab"
            :class="{ 'replace-tab--on': replaceTab === 'group' }"
            @tap="replaceTab = 'group'"
          >
            同营养组推荐（{{ currentSameGroupOptions.length }}）
          </text>
          <text
            class="replace-tab"
            :class="{ 'replace-tab--on': replaceTab === 'catalog' }"
            @tap="replaceTab = 'catalog'"
          >
            全部上架补剂
          </text>
        </view>

        <input
          v-if="replaceTab === 'catalog'"
          v-model="replaceKeyword"
          class="form-input replace-search"
          placeholder="搜索补剂名称、品牌或型号"
        />

        <view v-if="optionsLoading" class="replace-empty">
          <text>正在加载候选补剂…</text>
        </view>

        <scroll-view v-else scroll-y class="replace-list">
          <view v-if="visibleReplaceCandidates.length === 0" class="replace-empty">
            <text>{{ replaceTab === 'group' ? '同营养组暂无其他上架补剂，可切到「全部上架补剂」搜索' : '没有匹配的补剂' }}</text>
          </view>
          <view
            v-for="cand in visibleReplaceCandidates"
            :key="cand.ingredientId"
            class="cand-row"
            :class="{ 'cand-row--on': replaceSelectedId === cand.ingredientId }"
            @tap="selectReplaceCandidate(cand)"
          >
            <view class="cand-main">
              <view class="cand-title-row">
                <text class="cand-name">{{ cand.name }}</text>
                <text v-if="cand.isCurrent" class="cand-tag">当前</text>
              </view>
              <text v-if="cand.brand || cand.productModel" class="cand-sub">
                {{ [cand.brand, cand.productModel].filter(Boolean).join(' · ') }}
              </text>
              <text v-if="cand.suggestedPackedAmount" class="cand-auto">
                建议每袋 {{ formatAmount(cand.suggestedPackedAmount) }}{{ cand.unit }}
                <text v-if="cand.estimatedPriceDelta !== null && cand.estimatedPriceDelta !== undefined">
                  · {{ formatDeltaLabel(cand.estimatedPriceDelta) }}
                </text>
              </text>
              <text v-else class="cand-auto cand-auto--muted">
                单位：{{ cand.unit }}（选中后可自动算量或手动填每袋量）
              </text>
            </view>
          </view>
        </scroll-view>

        <view class="replace-amount-row">
          <text class="form-label">每袋分装量（{{ selectedCandidateUnit || replaceTargetItem?.unit || '' }}）</text>
          <input
            v-model="replaceAmountInput"
            class="form-input"
            type="digit"
            placeholder="留空则按营养目标自动算量，也可手动微调"
          />
        </view>

        <view class="preview-actions">
          <button class="secondary-btn preview-btn" @tap="closeReplaceDrawer">取消</button>
          <button class="primary-btn preview-btn" @tap="confirmStageReplace">暂存替换</button>
        </view>
      </view>
    </view>

    <!-- 单独录入/修改调整说明弹窗（仅管理员） -->
    <view v-if="noteEditorVisible" class="modal-mask" @tap="closeNoteEditor">
      <view class="modal-panel" @tap.stop>
        <view class="modal-title">补剂调整说明</view>
        <text class="form-label">写给顾客的调整原因（发货后随站内信一并告知）</text>
        <textarea
          v-model="noteEditorText"
          class="form-textarea"
          placeholder="例如：为您更换为更适合的剂型与含量规格"
          maxlength="500"
        />
        <view class="quick-note-chips">
          <text
            v-for="phrase in QUICK_ADJUST_NOTES"
            :key="phrase"
            class="quick-note-chip"
            @tap="noteEditorText = phrase"
          >
            {{ phrase }}
          </text>
        </view>
        <button class="primary-btn" :disabled="savingNote" @tap="saveStandaloneNote">
          {{ savingNote ? '保存中…' : '保存说明' }}
        </button>
        <button class="secondary-btn" :disabled="savingNote" @tap="closeNoteEditor">取消</button>
      </view>
    </view>

    <!-- 线下退差登记弹窗（仅管理员，线下收款单发货后使用） -->
    <view v-if="offlineDiffVisible" class="modal-mask" @tap="closeOfflinePriceDiffDrawer">
      <view class="modal-panel" @tap.stop>
        <view class="modal-title">登记线下调品退差</view>
        <text class="ship-hint">
          本单为线下收款，请向顾客退还差价 ¥{{ money(order?.priceDiffRefundAmount) }} 后在此登记出账账户。
        </text>
        <text class="form-label">退款方式</text>
        <view class="channel-chips">
          <text
            v-for="opt in OFFLINE_REFUND_METHOD_OPTIONS"
            :key="opt.value"
            class="channel-chip"
            :class="{ 'channel-chip--on': offlineDiffMethod === opt.value }"
            @tap="selectOfflineDiffMethod(opt.value)"
          >
            {{ opt.label }}
          </text>
        </view>
        <text class="form-label">出账账户</text>
        <AccountPicker v-model="offlineDiffAccount" />
        <text class="form-label">备注（选填）</text>
        <input v-model="offlineDiffNote" class="form-input" placeholder="例如：已微信转给顾客" :maxlength="200" />
        <button class="primary-btn" :disabled="submitting" @tap="submitOfflinePriceDiffRefund">
          {{ submitting ? '提交中…' : '确认已线下退差' }}
        </button>
        <button class="secondary-btn" :disabled="submitting" @tap="closeOfflinePriceDiffDrawer">取消</button>
      </view>
    </view>
  </view>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import StaffShipDrawer from '../../components/shipping/StaffShipDrawer.vue'
import AdminCancelOrderDrawer, {
  type AdminCancelConfirmPayload,
  type AdminCancelPreview,
} from '../../components/order/AdminCancelOrderDrawer.vue'
import AccountPicker from '../../components/finance/AccountPicker.vue'
import { getLastAccount } from '../../utils/finance-account'
import { updateSupplementShippingAddress } from '../../api/waybillReceipt'
import { onLoad, onShow } from '@dcloudio/uni-app'
import {
  staffSupplementOrderApi,
  type StaffSupplementAdjustmentPreview,
  type StaffSupplementAftersaleCase,
  type StaffSupplementOrder,
  type StaffSupplementOrderItem,
  type StaffSupplementReplacementOptions,
  type SupplementOrderStatus,
  type SupplementReplacementCandidate,
} from '../../api/staff-supplement-orders'

const statusBarHeight = ref(0)
const orderId = ref('')
const order = ref<StaffSupplementOrder | null>(null)
const loading = ref(false)
const submitting = ref(false)

/** 管理员才有售后处理权；员工只能看记录 */
function getStoredUser(): { role?: string } | null {
  let stored = uni.getStorageSync('user')
  if (!stored || stored === '{}' || stored === '') {
    stored = uni.getStorageSync('userInfo')
  }
  if (typeof stored === 'string') {
    try {
      return JSON.parse(stored)
    } catch {
      return null
    }
  }
  return stored || null
}
const isAdmin = computed(() => getStoredUser()?.role === 'ADMIN')
const isAdminUser = isAdmin

const OFFLINE_PAY_CHANNEL_OPTIONS = [
  { value: 'OFFLINE_WECHAT', label: '线下微信转账', defaultAccount: 'PERSONAL_WECHAT' },
  { value: 'OFFLINE_ALIPAY', label: '线下支付宝', defaultAccount: 'PERSONAL_ALIPAY' },
  { value: 'OTHER', label: '其他线下收款', defaultAccount: 'PERSONAL_WECHAT' },
] as const

const confirmPayVisible = ref(false)
const confirmPayMethod = ref<'OFFLINE_WECHAT' | 'OFFLINE_ALIPAY' | 'OTHER'>('OFFLINE_WECHAT')
const confirmPayAccount = ref<string>('PERSONAL_WECHAT')
const confirmPayTxId = ref('')

const cancelDrawerVisible = ref(false)
const cancelPreview = ref<AdminCancelPreview | null>(null)

/** 售后处理弹窗状态 */
const resolveVisible = ref(false)
const resolving = ref(false)
const resolveCase = ref<StaffSupplementAftersaleCase | null>(null)
const resolveAction = ref<'REFUND' | 'RESHIP' | 'REGISTER_ONLY' | 'REJECT'>(
  'REFUND',
)
const resolveAmount = ref('')
const resolveNote = ref('')
const resolveConfirmLabel = computed(
  () =>
    ({
      REFUND: '确认退款',
      RESHIP: '确认补发',
      REGISTER_ONLY: '确认登记',
      REJECT: '确认驳回',
    })[resolveAction.value],
)

/** 只有待受理的售后才给处理按钮；处理中/已结束的不重复操作 */
function canResolve(record: StaffSupplementAftersaleCase) {
  return isAdmin.value && record.status === 'PENDING'
}

/** 发货弹窗状态（2026-10-31） */
const shipVisible = ref(false)

/**
 * 代改收货地址（2026-11-10）。
 *
 * 硬锁上线后「存根对不上 → 先改地址 → 再传存根」是唯一出路，
 * 打包间手上只有手机，所以这里补一个只能改未发货单的小面板（必填原因）。
 * 发货表单本身已经并到共用的 StaffShipDrawer（2026-11-11）。
 */
const addressVisible = ref(false)
const savingAddress = ref(false)
const addressForm = ref({
  recipientName: '',
  phone: '',
  province: '',
  city: '',
  district: '',
  detail: '',
  reason: '',
})

/**
 * 地址改一次 +1：抽屉收到这个变化就把存根结论清掉 —— 改完地址，
 * 之前那张存根核对的还是旧地址，必须重新传。
 */
const shipAddressRevision = ref(0)

/** 补剂单的收货信息是平台字段，拼成抽屉要的形状 */
const shipAddress = computed(() => {
  const current = order.value
  if (!current) return null
  return {
    recipientName: current.receiverName || '',
    phone: current.receiverPhone || '',
    regionText: current.receiverRegion || '',
    detailAddress: current.receiverDetail || '',
  }
})

/** 地区串（"上海市 上海市 普陀区"）拆成三段；拆不出来就留给员工改 */
function splitRegion(region: string) {
  const parts = String(region || '')
    .split(/\s+/)
    .filter(Boolean)
  return {
    province: parts[0] || '',
    city: parts[1] || parts[0] || '',
    district: parts[2] || '',
  }
}

function openAddressEditor() {
  const current = order.value
  if (!current) return
  const region = splitRegion(current.receiverRegion)
  addressForm.value = {
    recipientName: current.receiverName || '',
    phone: current.receiverPhone || '',
    province: region.province,
    city: region.city,
    district: region.district,
    detail: current.receiverDetail || '',
    reason: '',
  }
  addressVisible.value = true
}

function closeAddressEditor() {
  if (savingAddress.value) return
  addressVisible.value = false
}

async function saveAddressEditor() {
  if (savingAddress.value || !orderId.value) return
  const form = addressForm.value
  if (
    !form.recipientName.trim() ||
    !form.phone.trim() ||
    !form.province.trim() ||
    !form.city.trim() ||
    !form.detail.trim()
  ) {
    uni.showToast({ title: '请填完整收货地址', icon: 'none' })
    return
  }
  if (!form.reason.trim()) {
    uni.showToast({ title: '请写修改原因', icon: 'none' })
    return
  }

  savingAddress.value = true
  try {
    await updateSupplementShippingAddress(orderId.value, {
      recipientName: form.recipientName.trim(),
      phone: form.phone.trim(),
      province: form.province.trim(),
      city: form.city.trim(),
      district: form.district.trim(),
      detail: form.detail.trim(),
      reason: form.reason.trim(),
    })
    // 地址变了，之前那张存根的核对结果已经作废 —— 抽屉收到这个变化会清空重来
    shipAddressRevision.value += 1
    addressVisible.value = false
    uni.showToast({ title: '地址已改，请重新上传存根', icon: 'none' })
    await fetchOrder()
  } catch (error: any) {
    uni.showToast({ title: error?.message || '保存失败', icon: 'none' })
  } finally {
    savingAddress.value = false
  }
}
const STATUS_TEXT: Record<SupplementOrderStatus, string> = {
  PENDING_PAYMENT: '待确认收款',
  // 补剂没有生产环节：付了钱就能打标签发货（2026-11-02 起也不再录分装）
  PAID: '待发货',
  // 只留给历史遗留的分装单，和订单中心筛选同口径（2026-11-08）
  PACKING: '分装中',
  PACKED: '待发货',
  SHIPPED: '已发货',
  COMPLETED: '已完成',
  CANCELLED: '已取消',
  AFTERSALE: '售后中',
}

function statusText(value: string) {
  return STATUS_TEXT[value as SupplementOrderStatus] || value
}

function statusClass(value: string) {
  if (value === 'PENDING_PAYMENT') return 'status-tag--warn'
  if (value === 'AFTERSALE' || value === 'CANCELLED') return 'status-tag--muted'
  if (value === 'SHIPPED' || value === 'COMPLETED') return 'status-tag--done'
  return 'status-tag--doing'
}

/** 售后单的说法跟后台「补剂售后」页保持一致，别在这里另造一套词 */
const AFTERSALE_STATUS_TEXT: Record<string, string> = {
  PENDING: '待受理',
  PROCESSING: '处理中',
  RESOLVED: '已解决',
  REJECTED: '已驳回',
  CANCELLED: '已撤回',
}
const AFTERSALE_TYPE_TEXT: Record<string, string> = {
  REFUND: '退款',
  RESHIP: '补发',
  OTHER: '其他',
}

function aftersaleStatusText(value: string) {
  return AFTERSALE_STATUS_TEXT[value] || value
}

function aftersaleTypeText(value: string) {
  return AFTERSALE_TYPE_TEXT[value] || value
}

/** 只有「待受理 / 处理中」用橙色；已结束的一律灰色，不抢注意力 */
function aftersaleTone(value: string) {
  return value === 'PENDING' || value === 'PROCESSING' ? 'is-open' : 'is-closed'
}

/**
 * 2026-11-02：员工端不再录入分装信息。
 * 已付款（PAID）就可以直接打标签、发货；PACKING/PACKED 是旧单兼容。
 */
const canShip = computed(() =>
  order.value
    ? ['PAID', 'PACKING', 'PACKED'].includes(order.value.status)
    : false,
)

/** 管理员在未发货且非整单退款处理中时，可以替换补剂与修改调整说明 */
const canAdjustItems = computed(() =>
  Boolean(
    isAdminUser.value &&
      order.value &&
      ['PENDING_PAYMENT', 'PAID', 'PACKING', 'PACKED'].includes(order.value.status) &&
      !isRefundProcessing.value,
  ),
)

const QUICK_ADJUST_NOTES = [
  '为您替换为更适配狗狗体型与喂食习惯的规格',
  '原规格暂缺，已为您更换为同等营养标准的同效产品',
  '审核配方后已优化为更适合的剂型，用量已同步重算',
] as const

const OFFLINE_REFUND_METHOD_OPTIONS = [
  { value: 'WECHAT', label: '个人微信转账', defaultAccount: 'PERSONAL_WECHAT' },
  { value: 'ALIPAY', label: '个人支付宝', defaultAccount: 'PERSONAL_ALIPAY' },
  { value: 'BANK', label: '银行卡', defaultAccount: 'PERSONAL_BANK' },
  { value: 'OTHER', label: '其他', defaultAccount: 'PERSONAL_WECHAT' },
] as const

interface StagedAdjustment {
  ingredientId: string
  name: string
  brand: string | null
  productModel: string | null
  unit: string
  packedAmount: number | null
}

const replacementOptions = ref<StaffSupplementReplacementOptions | null>(null)
const optionsLoading = ref(false)
const draftAdjustments = ref<Record<string, StagedAdjustment>>({})
const draftAdjustmentNote = ref('')
const adjustmentPreview = ref<StaffSupplementAdjustmentPreview | null>(null)
const previewLoading = ref(false)
const savingAdjustment = ref(false)

const replaceDrawerVisible = ref(false)
const replaceTargetItem = ref<StaffSupplementOrderItem | null>(null)
const replaceTab = ref<'group' | 'catalog'>('group')
const replaceKeyword = ref('')
const replaceSelectedId = ref('')
const replaceAmountInput = ref('')

const noteEditorVisible = ref(false)
const noteEditorText = ref('')
const savingNote = ref(false)

const offlineDiffVisible = ref(false)
const offlineDiffMethod = ref<'WECHAT' | 'ALIPAY' | 'BANK' | 'OTHER'>('WECHAT')
const offlineDiffAccount = ref('PERSONAL_WECHAT')
const offlineDiffNote = ref('')

const draftCount = computed(() => Object.keys(draftAdjustments.value).length)
const hasDraftAdjustments = computed(() => draftCount.value > 0)

const currentSameGroupOptions = computed(() => {
  const item = replaceTargetItem.value
  if (!item || !replacementOptions.value) return []
  const row = replacementOptions.value.items.find((r) => r.orderItemId === item.id)
  return row?.sameGroupOptions || []
})

const visibleReplaceCandidates = computed<SupplementReplacementCandidate[]>(() => {
  if (replaceTab.value === 'group') {
    return currentSameGroupOptions.value
  }
  const all = replacementOptions.value?.catalogOptions || []
  const kw = replaceKeyword.value.trim().toLowerCase()
  if (!kw) return all.slice(0, 60)
  return all
    .filter((c) => {
      const hay = `${c.name} ${c.brand || ''} ${c.productModel || ''}`.toLowerCase()
      return hay.includes(kw)
    })
    .slice(0, 60)
})

const selectedCandidateObj = computed(() => {
  const id = replaceSelectedId.value
  if (!id) return null
  return (
    currentSameGroupOptions.value.find((c) => c.ingredientId === id) ||
    (replacementOptions.value?.catalogOptions || []).find((c) => c.ingredientId === id) ||
    null
  )
})

const selectedCandidateUnit = computed(() => selectedCandidateObj.value?.unit || '')

const priceDiffStatusLabel = computed(() => {
  const status = String(order.value?.priceDiffRefundStatus || '').toUpperCase()
  if (status === 'PENDING_SHIP') {
    return order.value?.paymentMethod === 'WECHAT_PAY' ? '发货后自动退差' : '发货后线下退差'
  }
  if (status === 'PENDING' || status === 'PROCESSING') return '微信退款中'
  if (status === 'SUCCESS') return '已原路退回'
  if (status === 'FAILED') return '自动退差失败'
  if (status === 'OFFLINE_PENDING') return '待登记线下退差'
  if (status === 'OFFLINE_DONE') return '已线下退还'
  if ((order.value?.priceDiffSubsidyAmount || 0) > 0) return '商家承担差价'
  return '已调整'
})

const priceDiffToneClass = computed(() => {
  const status = String(order.value?.priceDiffRefundStatus || '').toUpperCase()
  if (status === 'SUCCESS' || status === 'OFFLINE_DONE') return 'diff-status--done'
  if (status === 'FAILED' || status === 'OFFLINE_PENDING') return 'diff-status--warn'
  return 'diff-status--doing'
})

function money(value: number | null | undefined) {
  return Number(value || 0).toFixed(2)
}

function formatDeltaLabel(delta: number) {
  if (Math.abs(delta) < 0.005) return '同价'
  if (delta < 0) return `省 ¥${Math.abs(delta).toFixed(2)}`
  return `贵 ¥${delta.toFixed(2)}（不补款）`
}

function displayItemName(item: StaffSupplementOrderItem) {
  return draftAdjustments.value[item.id]?.name || item.name
}

function displayItemUnit(item: StaffSupplementOrderItem) {
  return draftAdjustments.value[item.id]?.unit || item.unit
}

function displayItemAmount(item: StaffSupplementOrderItem) {
  const staged = draftAdjustments.value[item.id]
  if (staged) {
    const previewRow = adjustmentPreview.value?.items.find((r) => r.orderItemId === item.id)
    if (previewRow?.after.packedAmount) return previewRow.after.packedAmount
    if (staged.packedAmount) return staged.packedAmount
  }
  return item.packedAmount
}

function displayItemSource(item: StaffSupplementOrderItem) {
  const staged = draftAdjustments.value[item.id]
  if (staged) {
    return [staged.brand, staged.productModel].filter(Boolean).join(' · ')
  }
  return [item.brand, item.productModel].filter(Boolean).join(' · ')
}

async function ensureReplacementOptionsLoaded() {
  if (replacementOptions.value && replacementOptions.value.orderId === orderId.value) return
  if (!orderId.value) return
  optionsLoading.value = true
  try {
    const res = await staffSupplementOrderApi.getReplacementOptions(orderId.value)
    if (res.code === 0 && res.data) {
      replacementOptions.value = res.data
    } else {
      uni.showToast({ title: res.message || '加载候选失败', icon: 'none' })
    }
  } catch {
    uni.showToast({ title: '加载候选失败', icon: 'none' })
  } finally {
    optionsLoading.value = false
  }
}

async function openReplaceDrawer(item: StaffSupplementOrderItem) {
  if (!canAdjustItems.value) return
  replaceTargetItem.value = item
  replaceKeyword.value = ''
  const existingDraft = draftAdjustments.value[item.id]
  replaceSelectedId.value = existingDraft?.ingredientId || item.ingredientId
  if (existingDraft) {
    if (existingDraft.packedAmount !== null) {
      replaceAmountInput.value = String(existingDraft.packedAmount)
    } else {
      const previewRow = adjustmentPreview.value?.items.find(
        (row) => row.orderItemId === item.id,
      )
      replaceAmountInput.value =
        previewRow?.after.packedAmount != null
          ? String(previewRow.after.packedAmount)
          : ''
    }
  } else {
    replaceAmountInput.value = String(item.packedAmount)
  }
  if (!hasDraftAdjustments.value) {
    draftAdjustmentNote.value = order.value?.adjustmentNote || ''
  }
  replaceDrawerVisible.value = true
  await ensureReplacementOptionsLoaded()
  replaceTab.value = currentSameGroupOptions.value.length > 0 ? 'group' : 'catalog'
}

function closeReplaceDrawer() {
  replaceDrawerVisible.value = false
}

function selectReplaceCandidate(cand: SupplementReplacementCandidate) {
  replaceSelectedId.value = cand.ingredientId
  if (cand.suggestedPackedAmount && cand.suggestedPackedAmount > 0) {
    replaceAmountInput.value = String(cand.suggestedPackedAmount)
  } else if (
    replaceTargetItem.value &&
    cand.ingredientId === replaceTargetItem.value.ingredientId
  ) {
    replaceAmountInput.value = String(replaceTargetItem.value.packedAmount)
  } else {
    replaceAmountInput.value = ''
  }
}

function buildAdjustItemsPayload() {
  return Object.entries(draftAdjustments.value).map(([orderItemId, staged]) => ({
    orderItemId,
    ingredientId: staged.ingredientId,
    ...(staged.packedAmount !== null ? { packedAmount: staged.packedAmount } : {}),
  }))
}

async function refreshAdjustmentPreview() {
  if (!orderId.value || !hasDraftAdjustments.value) {
    adjustmentPreview.value = null
    return
  }
  previewLoading.value = true
  try {
    const res = await staffSupplementOrderApi.previewAdjustItems(orderId.value, {
      items: buildAdjustItemsPayload(),
      adjustmentNote: draftAdjustmentNote.value.trim() || null,
    })
    if (res.code === 0 && res.data) {
      adjustmentPreview.value = res.data
    } else {
      uni.showToast({ title: res.message || '算价预览失败', icon: 'none' })
    }
  } catch (error: any) {
    uni.showToast({ title: error?.message || '算价预览失败', icon: 'none' })
  } finally {
    previewLoading.value = false
  }
}

async function confirmStageReplace() {
  const item = replaceTargetItem.value
  if (!item) return
  const targetId = replaceSelectedId.value || item.ingredientId
  const rawAmt = replaceAmountInput.value.trim()
  let parsedAmt: number | null = null
  if (rawAmt) {
    const n = Number(rawAmt)
    if (!Number.isFinite(n) || n <= 0) {
      uni.showToast({ title: '每袋分装量需大于 0', icon: 'none' })
      return
    }
    parsedAmt = n
  }
  const cand = selectedCandidateObj.value
  const sameIngredient = targetId === item.ingredientId
  const sameAmount = parsedAmt === null || Math.abs(parsedAmt - item.packedAmount) < 1e-6
  if (sameIngredient && sameAmount) {
    const next = { ...draftAdjustments.value }
    delete next[item.id]
    draftAdjustments.value = next
    replaceDrawerVisible.value = false
    await refreshAdjustmentPreview()
    return
  }

  // 换成新补剂且管理员未改动输入框里自动带出的建议分装量时，不作为手填覆盖提交，
  // 交由后端按营养目标自动算量并保留精确实需量。
  const matchedSuggested =
    !sameIngredient &&
    parsedAmt !== null &&
    cand?.suggestedPackedAmount != null &&
    Math.abs(parsedAmt - cand.suggestedPackedAmount) < 1e-6

  draftAdjustments.value = {
    ...draftAdjustments.value,
    [item.id]: {
      ingredientId: targetId,
      name: cand?.name || item.name,
      brand: cand ? cand.brand : item.brand,
      productModel: cand ? cand.productModel : item.productModel,
      unit: cand?.unit || item.unit,
      packedAmount: matchedSuggested ? null : parsedAmt,
    },
  }
  replaceDrawerVisible.value = false
  await refreshAdjustmentPreview()
  const missing = adjustmentPreview.value?.items.find(
    (row) => row.orderItemId === item.id && row.needsManualAmount,
  )
  if (missing) {
    uni.showToast({
      title: missing.manualAmountReason || '请点「重选」手动填写每袋分装量',
      icon: 'none',
      duration: 2800,
    })
  }
}

function discardDraftAdjustments() {
  draftAdjustments.value = {}
  adjustmentPreview.value = null
}

async function submitAdjustment() {
  if (savingAdjustment.value || !orderId.value || !hasDraftAdjustments.value) return
  const missing = adjustmentPreview.value?.items.find((row) => row.needsManualAmount)
  if (missing) {
    uni.showToast({
      title: `「${missing.after.name}」请先填写每袋分装量`,
      icon: 'none',
    })
    return
  }
  savingAdjustment.value = true
  try {
    const res = await staffSupplementOrderApi.applyAdjustItems(orderId.value, {
      items: buildAdjustItemsPayload(),
      adjustmentNote: draftAdjustmentNote.value.trim() || null,
    })
    if (res.code === 0) {
      draftAdjustments.value = {}
      adjustmentPreview.value = null
      replacementOptions.value = null
      uni.showToast({ title: '补剂调整已保存', icon: 'success' })
      await fetchOrder()
    } else {
      uni.showToast({ title: res.message || '保存失败', icon: 'none' })
    }
  } catch (error: any) {
    uni.showToast({ title: error?.message || '保存失败', icon: 'none' })
  } finally {
    savingAdjustment.value = false
  }
}

const canSplitSets = computed(() =>
  Boolean(
    canAdjustItems.value &&
      !hasDraftAdjustments.value &&
      (order.value?.portionMultiplier || 1) === 1 &&
      (order.value?.items || []).length > 0 &&
      (order.value?.items || []).every((item) => (item.bags || 1) === 1),
  ),
)

const splittingSets = ref(false)

function openSplitSetsPicker() {
  if (!canSplitSets.value || splittingSets.value || !order.value) return
  const options = [2, 3, 4]
  uni.showActionSheet({
    itemList: options.map((n) => `拆分为 ${n} 套独立分装`),
    success: ({ tapIndex }) => {
      const targetSets = options[tapIndex]
      if (!targetSets) return
      uni.showModal({
        title: `拆分为 ${targetSets} 套？`,
        content: `每项补剂用量与对应食材重量将按比例平均拆成 ${targetSets} 套（共 ${(order.value?.items?.length || 0) * targetSets} 袋，并自动生成 ${targetSets} 张外袋套装封面贴）。顾客实付金额不变，确认拆分？`,
        confirmText: '确认拆分',
        success: (res) => {
          if (res.confirm) void executeSplitSets(targetSets)
        },
      })
    },
  })
}

async function executeSplitSets(targetSets: number) {
  if (splittingSets.value || !orderId.value) return
  splittingSets.value = true
  try {
    const res = await staffSupplementOrderApi.splitSets(orderId.value, {
      targetSets,
    })
    if (res.code === 0) {
      uni.showToast({ title: `已拆分为 ${targetSets} 套`, icon: 'success' })
      await fetchOrder()
    } else {
      uni.showToast({ title: res.message || '拆分失败', icon: 'none' })
    }
  } catch (error: any) {
    uni.showToast({ title: error?.message || '拆分失败', icon: 'none' })
  } finally {
    splittingSets.value = false
  }
}

function openNoteEditor() {
  noteEditorText.value = order.value?.adjustmentNote || ''
  noteEditorVisible.value = true
}

function closeNoteEditor() {
  if (savingNote.value) return
  noteEditorVisible.value = false
}

async function saveStandaloneNote() {
  if (savingNote.value || !orderId.value) return
  savingNote.value = true
  try {
    const res = await staffSupplementOrderApi.updateAdjustmentNote(
      orderId.value,
      noteEditorText.value.trim() || null,
    )
    if (res.code === 0) {
      noteEditorVisible.value = false
      uni.showToast({ title: '调整说明已保存', icon: 'success' })
      await fetchOrder()
    } else {
      uni.showToast({ title: res.message || '保存失败', icon: 'none' })
    }
  } catch (error: any) {
    uni.showToast({ title: error?.message || '保存失败', icon: 'none' })
  } finally {
    savingNote.value = false
  }
}

async function handleRetryPriceDiffRefund() {
  if (submitting.value || !orderId.value) return
  submitting.value = true
  try {
    const res = await staffSupplementOrderApi.retryPriceDiffRefund(orderId.value)
    if (res.code === 0) {
      uni.showToast({ title: '已发起微信退差', icon: 'success' })
      await fetchOrder()
    } else {
      uni.showToast({ title: res.message || '重试失败', icon: 'none' })
    }
  } catch (error: any) {
    uni.showToast({ title: error?.message || '重试失败', icon: 'none' })
  } finally {
    submitting.value = false
  }
}

function openOfflinePriceDiffDrawer() {
  offlineDiffMethod.value = 'WECHAT'
  offlineDiffAccount.value = getLastAccount() || 'PERSONAL_WECHAT'
  offlineDiffNote.value = ''
  offlineDiffVisible.value = true
}

function closeOfflinePriceDiffDrawer() {
  if (submitting.value) return
  offlineDiffVisible.value = false
}

function selectOfflineDiffMethod(method: 'WECHAT' | 'ALIPAY' | 'BANK' | 'OTHER') {
  offlineDiffMethod.value = method
  const match = OFFLINE_REFUND_METHOD_OPTIONS.find((o) => o.value === method)
  if (match) offlineDiffAccount.value = match.defaultAccount
}

async function submitOfflinePriceDiffRefund() {
  if (submitting.value || !orderId.value) return
  submitting.value = true
  try {
    const res = await staffSupplementOrderApi.registerOfflinePriceDiffRefund(orderId.value, {
      method: offlineDiffMethod.value,
      payerAccount: offlineDiffAccount.value,
      ...(offlineDiffNote.value.trim() ? { note: offlineDiffNote.value.trim() } : {}),
    })
    if (res.code === 0) {
      offlineDiffVisible.value = false
      uni.showToast({ title: '已登记线下退差', icon: 'success' })
      await fetchOrder()
    } else {
      uni.showToast({ title: res.message || '登记失败', icon: 'none' })
    }
  } catch (error: any) {
    uni.showToast({ title: error?.message || '登记失败', icon: 'none' })
  } finally {
    submitting.value = false
  }
}

/** 有未完结售后时，在订单状态旁边挂「售后中/退款中」 */
const openAftersaleLabel = computed(() => {
  const current = (order.value?.aftersaleCases || []).find((item) =>
    ['PENDING', 'PROCESSING'].includes(item.status),
  )
  if (!current) return ''
  return current.requestType === 'REFUND' ? '退款中' : '售后中'
})

const isRefundProcessing = computed(() => {
  if (cancelPreview.value?.hasPendingRefund) return true
  if (order.value?.isRefundProcessing) return true
  const rs = String(order.value?.refundStatus || '').toUpperCase()
  if (rs === 'PENDING' || rs === 'PROCESSING') return true
  return (order.value?.aftersaleCases || []).some((c) => {
    if (
      c.requestType !== 'REFUND' ||
      !['PENDING', 'PROCESSING'].includes(c.status)
    ) {
      return false
    }
    const caseRefundStatus = String(c.refundStatus || '').toUpperCase()
    return !['FAILED', 'ABNORMAL', 'CLOSED'].includes(caseRefundStatus)
  })
})

const canAdminCancel = computed(() => {
  if (!isAdminUser.value || !order.value) return false
  if (cancelPreview.value) return cancelPreview.value.cancellable
  return ['PENDING_PAYMENT', 'PAID'].includes(order.value.status)
})

const cancelButtonLabel = computed(() => {
  const s = cancelPreview.value?.scenario
  if (s === 'WECHAT_REFUND' || s === 'OFFLINE_REFUND') {
    return '取消订单（联动退款）'
  }
  return '取消订单'
})

const cancelLockNotice = computed(() => {
  if (!order.value || order.value.status === 'CANCELLED') return ''
  if (cancelPreview.value?.lockReason) return cancelPreview.value.lockReason
  if (['PACKING', 'PACKED'].includes(order.value.status)) {
    return '订单已进入分装或已分装待发货，不可直接取消；如需退款请走售后。'
  }
  if (['SHIPPED', 'COMPLETED'].includes(order.value.status)) {
    return '订单已发货或已完成，不可直接取消；如需退款请走售后。'
  }
  return ''
})

const cancelOrderMeta = computed(() => ({
  orderNo: order.value?.orderNo || '',
  typeLabel: '补剂订单',
  customerName: order.value?.receiverName || '顾客',
  dogName: order.value?.dogName || '',
  statusLabel: order.value ? statusText(order.value.status) : '',
}))

const fullAddress = computed(() => {
  if (!order.value) return '—'
  return [order.value.receiverRegion, order.value.receiverDetail].filter(Boolean).join(' ') || '—'
})

function formatAmount(value: number) {
  return Number.isInteger(value) ? String(value) : value.toFixed(1)
}

function formatTime(value: string) {
  if (!value) return '—'
  const d = new Date(value)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

async function fetchOrder() {
  loading.value = true
  try {
    const res = await staffSupplementOrderApi.detail(orderId.value)
    if (res.code === 0 && res.data) {
      order.value = res.data
      if (isAdminUser.value) {
        void loadCancelPreview()
      }
    } else {
      uni.showToast({ title: res.message || '加载失败', icon: 'none' })
    }
  } catch (error) {
    console.error('[SupplementOrderDetail] 加载失败:', error)
    uni.showToast({ title: '加载失败', icon: 'none' })
  } finally {
    loading.value = false
  }
}

async function loadCancelPreview() {
  if (!orderId.value || !isAdminUser.value) return
  try {
    const res = await staffSupplementOrderApi.getCancelPreview(orderId.value)
    cancelPreview.value = res.code === 0 && res.data ? res.data : null
  } catch {
    cancelPreview.value = null
  }
}

function openConfirmPaymentDrawer() {
  if (!isAdminUser.value) return
  confirmPayMethod.value = 'OFFLINE_WECHAT'
  confirmPayAccount.value = getLastAccount() || 'PERSONAL_WECHAT'
  confirmPayTxId.value = ''
  confirmPayVisible.value = true
}

function closeConfirmPaymentDrawer() {
  if (submitting.value) return
  confirmPayVisible.value = false
}

function selectConfirmPayMethod(
  method: 'OFFLINE_WECHAT' | 'OFFLINE_ALIPAY' | 'OTHER',
) {
  confirmPayMethod.value = method
  confirmPayAccount.value =
    method === 'OFFLINE_ALIPAY' ? 'PERSONAL_ALIPAY' : 'PERSONAL_WECHAT'
}

async function submitConfirmPayment() {
  if (submitting.value || !orderId.value) return
  submitting.value = true
  try {
    const response = await staffSupplementOrderApi.confirmPayment(orderId.value, {
      paymentMethod: confirmPayMethod.value,
      payerAccount: confirmPayAccount.value,
      ...(confirmPayTxId.value.trim()
        ? { transactionId: confirmPayTxId.value.trim() }
        : {}),
    })
    if (response.code === 0) {
      confirmPayVisible.value = false
      uni.showToast({ title: '已确认收款', icon: 'success' })
      await fetchOrder()
    } else {
      uni.showToast({ title: response.message || '操作失败', icon: 'none' })
    }
  } catch (error) {
    console.error('[SupplementOrderDetail] 确认收款失败:', error)
    uni.showToast({ title: '操作失败', icon: 'none' })
  } finally {
    submitting.value = false
  }
}

function openResolve(
  record: StaffSupplementAftersaleCase,
  action: 'REFUND' | 'RESHIP' | 'REGISTER_ONLY' | 'REJECT',
) {
  resolveCase.value = record
  resolveAction.value = action
  // 退款默认带出订单实付；申请退款金额员工端看不到（后端已对 STAFF 脱敏），别再读那个字段
  resolveAmount.value =
    action === 'REFUND'
      ? String(order.value?.amountTotal ?? '')
      : ''
  resolveNote.value = ''
  resolveVisible.value = true
}

function closeResolve() {
  if (resolving.value) return
  resolveVisible.value = false
}

async function submitResolve() {
  if (!resolveCase.value || resolving.value) return
  const action = resolveAction.value
  const note = resolveNote.value.trim()

  if (action === 'REJECT' && !note) {
    uni.showToast({ title: '请填写驳回原因', icon: 'none' })
    return
  }

  let refundAmount: number | undefined
  if (action === 'REFUND' && resolveAmount.value.trim()) {
    const value = Number(resolveAmount.value)
    if (!Number.isFinite(value) || value <= 0) {
      uni.showToast({ title: '退款金额不正确', icon: 'none' })
      return
    }
    refundAmount = value
  }

  resolving.value = true
  try {
    const res = await staffSupplementOrderApi.resolveAftersale(
      resolveCase.value.id,
      {
        resolutionType: action,
        ...(refundAmount !== undefined ? { refundAmount } : {}),
        ...(note ? { note } : {}),
        ...(action === 'REJECT' ? { rejectReason: note } : {}),
      },
    )
    if (res.code === 0) {
      const successText: Record<typeof action, string> = {
        REFUND: '退款已发起',
        RESHIP: '补发单已生成',
        REGISTER_ONLY: '已登记完成',
        REJECT: '已驳回',
      }
      uni.showToast({ title: successText[action], icon: 'success' })
      resolveVisible.value = false
      await fetchOrder()
    } else {
      uni.showToast({ title: res.message || '处理失败', icon: 'none' })
    }
  } catch (error) {
    console.error('[SupplementOrderDetail] 处理售后失败:', error)
    uni.showToast({ title: '处理失败', icon: 'none' })
  } finally {
    resolving.value = false
  }
}

function handleShip() {
  if (hasDraftAdjustments.value) {
    uni.showModal({
      title: '有未保存的补剂调整',
      content: '请先点击「确认保存调整」或「放弃修改」，再进行发货。',
      showCancel: false,
    })
    return
  }
  // 表单、存根核对、提交、微信同步都在共用抽屉里；这里只负责打开它
  shipVisible.value = true
}

/** 抽屉里发完货：关门 + 刷新这单（如有调品退差，给出自动退差结果或引导线下登记） */
async function onShipped() {
  shipVisible.value = false
  await fetchOrder()
  const current = order.value
  if (!current || !isAdminUser.value) return
  const diff = Number(current.priceDiffRefundAmount || 0)
  if (!(diff > 0)) return
  const status = String(current.priceDiffRefundStatus || '').toUpperCase()
  if (status === 'SUCCESS' || status === 'PROCESSING' || status === 'PENDING') {
    uni.showToast({
      title: `已发货，差价 ¥${diff.toFixed(2)} 已自动原路退回`,
      icon: 'none',
      duration: 2800,
    })
  } else if (status === 'FAILED') {
    uni.showModal({
      title: '发货成功，自动退差未完成',
      content: `差价 ¥${diff.toFixed(2)} 自动发起失败，请在详情页点击「立即重试微信退差」。`,
      showCancel: false,
    })
  } else if (status === 'OFFLINE_PENDING') {
    openOfflinePriceDiffDrawer()
  }
}

async function openCancelDrawer() {
  if (!isAdminUser.value || !orderId.value) return
  await loadCancelPreview()
  if (!cancelPreview.value?.cancellable) {
    uni.showToast({
      title:
        cancelPreview.value?.blockReason ||
        cancelPreview.value?.lockReason ||
        '当前订单不可取消',
      icon: 'none',
    })
    return
  }
  cancelDrawerVisible.value = true
}

async function submitCancelOrder(payload: AdminCancelConfirmPayload) {
  if (submitting.value || !orderId.value) return
  submitting.value = true
  try {
    const response = await staffSupplementOrderApi.cancel(orderId.value, payload)
    if (response.code === 0 && response.data) {
      cancelDrawerVisible.value = false
      uni.showToast({
        title:
          response.data.outcome === 'REFUND_PROCESSING'
            ? '已提交微信退款，到账后订单将自动取消'
            : response.data.message || '订单已取消',
        icon: 'none',
        duration: 2800,
      })
      await fetchOrder()
    } else {
      uni.showToast({ title: response.message || '取消失败', icon: 'none' })
    }
  } catch (error: any) {
    console.error('[SupplementOrderDetail] 取消失败:', error)
    uni.showToast({ title: error?.message || '取消失败', icon: 'none' })
  } finally {
    submitting.value = false
  }
}

function goToLabels() {
  if (hasDraftAdjustments.value) {
    uni.showModal({
      title: '有未保存的补剂调整',
      content: '请先点击「确认保存调整」或「放弃修改」，再进入打印标签页，避免打出旧标签。',
      showCancel: false,
    })
    return
  }
  uni.navigateTo({ url: `/pages/staff-supplement-orders/labels?id=${orderId.value}` })
}

function goBack() {
  uni.navigateBack()
}

onLoad((options) => {
  const info = uni.getSystemInfoSync()
  statusBarHeight.value = info.statusBarHeight || 0
  orderId.value = (options?.id as string) || ''
  if (!orderId.value) {
    uni.showToast({ title: '缺少订单参数', icon: 'none' })
    return
  }

  // 订单中心卡片上点了「发货」→ 加载完直接弹填单号。
  // 2026-11-08：补剂的 PAID 也算「待发货」（付了钱就能发），不能再只认 PACKED，
  // 否则列表点「发货」进来不会弹窗，员工以为按钮没反应。
  // 后端发货校验只接受 PAID / PACKED；历史 PACKING 单要先标分装完成，不在此列。
  const autoShip = options?.action === 'ship'
  void fetchOrder().then(() => {
    if (autoShip && ['PAID', 'PACKED'].includes(order.value?.status || '')) {
      handleShip()
    }
  })
})

let detailFirstShow = true
onShow(() => {
  if (detailFirstShow) {
    detailFirstShow = false
    return
  }
  // 从标签打印页返回时自动刷新，消除已打印的「待补打」红/橙条幅（有未保存草稿时不覆盖）
  if (orderId.value && !hasDraftAdjustments.value) {
    void fetchOrder()
  }
})
</script>

<style lang="scss" scoped>
.supplement-order-detail {
  min-height: 100vh;
  background-color: #f7f8f2;
  padding-bottom: 60rpx;
}

.header {
  position: fixed;
  top: 0;
  left: 0;
  right: 0;
  z-index: 100;
  background-color: #1e3a2f;
}

.nav-bar {
  display: flex;
  align-items: center;
  height: 88rpx;
  padding: 0 24rpx;
}

.back-btn {
  width: 60rpx;
  height: 60rpx;
  display: flex;
  align-items: center;
  justify-content: center;
}

.back-icon {
  font-size: 40rpx;
  color: #fbfcf7;
}

.header-title {
  flex: 1;
  text-align: center;
  font-size: 34rpx;
  font-weight: 600;
  color: #fbfcf7;
}

.header-actions {
  width: 60rpx;
}

.header-placeholder {
  width: 100%;
}

.state-block {
  padding: 160rpx 40rpx;
  text-align: center;
}

.state-text {
  font-size: 26rpx;
  color: #968f6d;
}

.card {
  margin: 24rpx;
  padding: 24rpx;
  border-radius: 16rpx;
  background-color: #ffffff;
}

.card-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 20rpx;
}

.status-tags {
  display: flex;
  align-items: center;
  gap: 8rpx;
}

.order-no {
  font-size: 30rpx;
  font-weight: 600;
  color: #26261f;
}

.status-tag {
  padding: 4rpx 16rpx;
  border-radius: 999rpx;
  font-size: 22rpx;
}

.status-tag--warn {
  background-color: #fdf4e3;
  color: #a97c33;
}

.status-tag--doing {
  background-color: #eef3ea;
  color: #2b5040;
}

.status-tag--done {
  background-color: #f2f4ea;
  color: #6b6653;
}

.status-tag--muted {
  background-color: #f2f4ea;
  color: #968f6d;
}

.info-row {
  display: flex;
  align-items: flex-start;
  margin-bottom: 12rpx;
}

.info-row--total {
  margin-top: 4rpx;
  padding-top: 14rpx;
  border-top: 1rpx solid #f2f4ea;
}

.info-label {
  width: 150rpx;
  font-size: 26rpx;
  color: #968f6d;
}

.info-value {
  flex: 1;
  font-size: 26rpx;
  color: #26261f;
}

.info-value--warn {
  color: #a97c33;
}

/* 售后记录（2026-10-30）：一条一条分开，多条时能看出是两次不同的申请 */
.aftersale-row {
  margin-top: 16rpx;
}
.aftersale-row + .aftersale-row {
  padding-top: 18rpx;
  border-top: 1rpx solid #f2f4ea;
}
.aftersale-actions {
  display: flex;
  gap: 12rpx;
  margin-top: 16rpx;
}
.mini-btn {
  margin: 0;
  padding: 10rpx 22rpx;
  border: 1rpx solid #d9dfcf;
  border-radius: 10rpx;
  background: #fbfcf7;
  color: #2b5040;
  font-size: 24rpx;
  line-height: 1.4;
}
.mini-btn.primary {
  background: #1e3a2f;
  border-color: #1e3a2f;
  color: #f7f3e8;
}
.resolve-summary {
  padding: 16rpx 20rpx;
  margin-bottom: 12rpx;
  background: #f7f8f2;
  border-radius: 12rpx;
}
.resolve-summary text {
  display: block;
  margin: 4rpx 0;
  color: #606266;
  font-size: 24rpx;
}
.form-textarea {
  width: 100%;
  min-height: 140rpx;
  padding: 16rpx 20rpx;
  background: #f6f7f6;
  border-radius: 10rpx;
  font-size: 26rpx;
  color: #303133;
  box-sizing: border-box;
}
.form-hint {
  display: block;
  margin-top: 8rpx;
  color: #909399;
  font-size: 22rpx;
}
.aftersale-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 10rpx;
}
.aftersale-no {
  font-size: 26rpx;
  color: #26261f;
  font-family: monospace;
}
.aftersale-status {
  flex: none;
  padding: 4rpx 14rpx;
  border-radius: 16rpx;
  font-size: 22rpx;
}
.aftersale-status.is-open {
  background: #fdf6ec;
  color: #b88230;
}
.aftersale-status.is-closed {
  background: #f0f2f5;
  color: #8a8f99;
}

.total-value {
  flex: 1;
  font-size: 34rpx;
  font-weight: 700;
  color: #1e3a2f;
}

.section-head {
  margin-bottom: 18rpx;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12rpx;
}

.section-head-right {
  display: flex;
  align-items: center;
  gap: 14rpx;
}

.split-sets-btn {
  padding: 6rpx 16rpx;
  border-radius: 999rpx;
  font-size: 22rpx;
  font-weight: 600;
  color: #1e3a2f;
  background-color: #eef4ea;
  border: 1rpx solid #c8d9bf;
}

.section-title {
  font-size: 30rpx;
  font-weight: 600;
  color: #26261f;
}

.section-sub {
  display: block;
  margin-top: 6rpx;
  font-size: 24rpx;
  color: #968f6d;
}

.item-row {
  display: flex;
  align-items: flex-start;
  padding: 16rpx 0;
  border-bottom: 1rpx solid #f7f8f2;
}

.item-row:last-child {
  border-bottom: none;
}

.item-main {
  flex: 1;
}

.item-name {
  font-size: 28rpx;
  font-weight: 600;
  color: #26261f;
}

.item-spec {
  display: block;
  margin-top: 6rpx;
  font-size: 24rpx;
  color: #6b6653;
}

.item-source {
  display: block;
  margin-top: 4rpx;
  font-size: 22rpx;
  color: #968f6d;
}

.item-side {
  margin-left: 16rpx;
}

.item-packed {
  font-size: 22rpx;
  color: #2b5040;
}

.item-unpacked {
  font-size: 22rpx;
  color: #a97c33;
}

.pack-row {
  padding: 16rpx 0;
  border-bottom: 1rpx solid #f7f8f2;
}

.pack-name {
  font-size: 27rpx;
  font-weight: 600;
  color: #26261f;
}

.pack-fields {
  display: flex;
  align-items: center;
  margin-top: 12rpx;
}

.pack-input {
  flex: 1;
  height: 68rpx;
  padding: 0 18rpx;
  margin-right: 16rpx;
  border-radius: 10rpx;
  background-color: #f7f8f2;
  font-size: 26rpx;
  color: #26261f;
}

.pack-picker {
  flex: 1;
  height: 68rpx;
  display: flex;
  align-items: center;
  padding: 0 18rpx;
  border-radius: 10rpx;
  background-color: #f7f8f2;
}

.pack-picker--empty {
  border: 1rpx dashed #d8bc85;
}

.pack-picker-text {
  font-size: 26rpx;
  color: #26261f;
}

.schedule-picker {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 22rpx 24rpx;
  background: #f5f7fa;
  border-radius: 10rpx;
  color: #303133;
  font-size: 28rpx;
  margin-bottom: 16rpx;
}
.schedule-arrow { color: #c0c4cc; font-size: 34rpx; }
.secondary-btn {
  margin-top: 12rpx;
  background: #ecf5ff;
  color: #409eff;
  border-radius: 40rpx;
  font-size: 28rpx;
}
.primary-btn {
  margin-top: 24rpx;
  height: 88rpx;
  line-height: 88rpx;
  border-radius: 12rpx;
  background-color: #1e3a2f;
  color: #fbfcf7;
  font-size: 30rpx;
}

.primary-btn[disabled] {
  opacity: 0.6;
}

.secondary-btn {
  margin-top: 20rpx;
  height: 88rpx;
  line-height: 88rpx;
  border-radius: 12rpx;
  background-color: #f2f4ea;
  color: #2b5040;
  font-size: 30rpx;
}

.action-bar {
  padding: 0 24rpx;
}

/* ===== 发货弹窗（2026-10-31，与鲜食单同一套字段） ===== */
.modal-mask {
  position: fixed; inset: 0; z-index: 60;
  background: rgba(0, 0, 0, 0.45);
  display: flex; align-items: flex-end;
}
.modal-panel {
  width: 100%; background: #fff;
  border-radius: 28rpx 28rpx 0 0;
  padding: 32rpx 32rpx calc(32rpx + env(safe-area-inset-bottom));
}
.modal-title { font-size: 32rpx; font-weight: 700; color: #1e3a2f; margin-bottom: 24rpx; }
.form-label { display: block; margin: 20rpx 0 10rpx; font-size: 24rpx; color: #606266; }
.form-input, .form-picker {
  height: 80rpx; line-height: 80rpx; padding: 0 20rpx;
  background: #f6f7f6; border-radius: 10rpx; font-size: 28rpx; color: #303133;
}

.ship-hint { display: block; margin: 20rpx 0; font-size: 24rpx; color: #909399; line-height: 1.6; }

/* 存根块下面的改地址入口（2026-11-10）：小字靠右，不抢主流程 */
.addr-link-row { display: flex; justify-content: flex-end; margin: 4rpx 0 16rpx; }
.addr-link { font-size: 23rpx; color: #2b5040; }
/* 省 / 市 / 区 三个短输入并排 */
.region-row { display: flex; gap: 10rpx; }
.region-input { flex: 1; min-width: 0; }

.refund-processing-banner {
  background: #fef8ec;
  border: 1rpx solid #f3d59b;
}
.refund-processing-text {
  font-size: 25rpx;
  color: #9a5b13;
  font-weight: 600;
}
.danger-cancel-btn {
  margin-top: 20rpx;
  height: 88rpx;
  line-height: 88rpx;
  border-radius: 12rpx;
  background: #fdf2f2;
  color: #c93a32;
  border: 1rpx solid #f5c2c0;
  font-size: 28rpx;
  font-weight: 600;
}
.lock-notice-box {
  margin-top: 20rpx;
  padding: 18rpx 22rpx;
  border-radius: 12rpx;
  background: #f5f6f2;
}
.lock-notice-text {
  font-size: 23rpx;
  color: #7c7a70;
  line-height: 1.5;
}
.channel-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 12rpx;
  margin-bottom: 12rpx;
}
.channel-chip {
  display: inline-flex;
  align-items: center;
  height: 68rpx;
  padding: 0 22rpx;
  border-radius: 999rpx;
  font-size: 24rpx;
  color: #3c3b34;
  background: #f5f6f0;
  border: 1rpx solid #dcdfd2;
}
.channel-chip--on {
  background: #1e3a2f;
  border-color: #1e3a2f;
  color: #fbfcf7;
  font-weight: 600;
}

.adjusted-reprint-banner {
  background: #fdf4e3;
  border: 1rpx solid #efd29c;
}
.adjusted-reprint-text {
  font-size: 26rpx;
  font-weight: 600;
  color: #9a5b13;
}
.item-head-line {
  display: flex;
  align-items: center;
  gap: 10rpx;
  flex-wrap: wrap;
}
.item-badge {
  padding: 2rpx 12rpx;
  border-radius: 999rpx;
  font-size: 20rpx;
  font-weight: 600;
}
.item-badge--adjusted {
  background: #eef3ea;
  color: #2b5040;
}
.item-badge--draft {
  background: #fdf4e3;
  color: #a97c33;
}
.item-orig-hint {
  display: block;
  margin-top: 6rpx;
  font-size: 22rpx;
  color: #968f6d;
}
.item-action {
  margin-left: 16rpx;
  flex-shrink: 0;
  display: flex;
  align-items: center;
}
.replace-btn {
  padding: 10rpx 22rpx;
  border-radius: 999rpx;
  font-size: 23rpx;
  font-weight: 600;
  color: #1e3a2f;
  background: #eef3ea;
  border: 1rpx solid #c8d7cb;
}
.preview-card {
  border: 1rpx solid #d8e2d5;
  background: #fbfcf8;
}
.preview-loading {
  padding: 20rpx 0;
  font-size: 24rpx;
  color: #968f6d;
}
.fee-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 8rpx 0;
  font-size: 26rpx;
  color: #26261f;
}
.fee-row--refund {
  color: #2b5040;
  font-weight: 700;
}
.fee-row--subsidy {
  color: #a97c33;
  font-weight: 600;
}
.quick-note-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 10rpx;
  margin-top: 14rpx;
}
.quick-note-chip {
  padding: 8rpx 16rpx;
  border-radius: 999rpx;
  font-size: 22rpx;
  color: #4a554c;
  background: #f2f4ea;
}
.preview-actions {
  display: flex;
  gap: 16rpx;
  margin-top: 24rpx;
}
.preview-btn {
  flex: 1;
  margin-top: 0 !important;
}
.edit-note-link {
  font-size: 25rpx;
  font-weight: 600;
  color: #2b5040;
}
.note-content {
  display: block;
  font-size: 26rpx;
  line-height: 1.6;
  color: #26261f;
}
.note-empty {
  display: block;
  font-size: 24rpx;
  line-height: 1.6;
  color: #968f6d;
}
.diff-status-tag {
  padding: 4rpx 16rpx;
  border-radius: 999rpx;
  font-size: 22rpx;
  font-weight: 600;
}
.diff-status--done {
  background: #eef3ea;
  color: #2b5040;
}
.diff-status--doing {
  background: #f2f4ea;
  color: #6b6653;
}
.diff-status--warn {
  background: #fdf4e3;
  color: #a97c33;
}
.info-value--refund {
  color: #2b5040;
  font-weight: 700;
}
.diff-actions {
  margin-top: 20rpx;
}
.replace-modal {
  max-height: 82vh;
  display: flex;
  flex-direction: column;
}
.replace-current-box {
  padding: 16rpx 20rpx;
  border-radius: 12rpx;
  background: #f7f8f2;
  margin-bottom: 18rpx;
}
.replace-current-label {
  display: block;
  font-size: 21rpx;
  color: #968f6d;
}
.replace-current-name {
  display: block;
  margin-top: 4rpx;
  font-size: 28rpx;
  font-weight: 600;
  color: #1e3a2f;
}
.replace-current-sub {
  display: block;
  margin-top: 4rpx;
  font-size: 23rpx;
  color: #6b6653;
}
.replace-tabs {
  display: flex;
  gap: 12rpx;
  margin-bottom: 16rpx;
}
.replace-tab {
  flex: 1;
  text-align: center;
  height: 64rpx;
  line-height: 64rpx;
  border-radius: 10rpx;
  font-size: 24rpx;
  color: #6b6653;
  background: #f5f6f0;
}
.replace-tab--on {
  background: #1e3a2f;
  color: #fbfcf7;
  font-weight: 600;
}
.replace-search {
  margin-bottom: 14rpx;
}
.replace-list {
  max-height: 420rpx;
  margin-bottom: 12rpx;
}
.replace-empty {
  padding: 40rpx 16rpx;
  text-align: center;
  font-size: 24rpx;
  color: #968f6d;
}
.cand-row {
  padding: 18rpx 20rpx;
  border-radius: 12rpx;
  border: 2rpx solid #eceee4;
  margin-bottom: 12rpx;
  background: #ffffff;
}
.cand-row--on {
  border-color: #1e3a2f;
  background: #f4f7f2;
}
.cand-title-row {
  display: flex;
  align-items: center;
  gap: 10rpx;
}
.cand-name {
  font-size: 27rpx;
  font-weight: 600;
  color: #26261f;
}
.cand-tag {
  padding: 2rpx 10rpx;
  border-radius: 999rpx;
  font-size: 20rpx;
  background: #eef3ea;
  color: #2b5040;
}
.cand-sub {
  display: block;
  margin-top: 6rpx;
  font-size: 22rpx;
  color: #6b6653;
}
.cand-auto {
  display: block;
  margin-top: 6rpx;
  font-size: 23rpx;
  font-weight: 600;
  color: #2b5040;
}
.cand-auto--muted {
  font-weight: 400;
  color: #968f6d;
}
.replace-amount-row {
  margin-top: 8rpx;
}
</style>
