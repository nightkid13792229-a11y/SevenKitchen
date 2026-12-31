<template>
  <view class="order-detail">
    <!-- 加载状态 -->
    <view v-if="loading" class="loading-state">
      <text class="loading-text">加载中...</text>
    </view>

    <!-- 订单详情内容 -->
    <view v-else-if="order" class="detail-content" :class="{ 'is-voided': isCancelled }">
      <!-- 顶部：状态 + 四段进度（2026-10-30 改版） -->
      <view class="hero" :class="heroTone">
        <view class="hero-row">
          <view class="hero-main">
            <view class="hero-status-line">
              <text class="hero-status">{{ heroStatusLabel }}</text>
              <text v-if="order.isSelfUse" class="hero-self-use-badge">自用</text>
            </view>
            <text class="hero-sub">{{ heroSubline }}</text>
            <view class="hero-no-row">
              <text class="hero-no">{{ displayOrderNo }}</text>
              <text class="hero-copy" @tap="copyOrderId">复制</text>
            </view>
          </view>
          <text v-if="heroTag" class="hero-tag">{{ heroTag }}</text>
        </view>

        <view class="steps">
          <view
            v-for="(step, index) in progressSteps"
            :key="index"
            class="step"
            :class="{ done: step.done, current: step.current }"
          >
            <view class="step-line"></view>
            <view class="step-dot"></view>
            <text class="step-name">{{ step.name }}</text>
            <text class="step-time">{{ step.time }}</text>
          </view>
        </view>
      </view>

      <!-- 主操作：贴着状态放，不用滑到最底下才够得着 -->
      <view v-if="primaryAction || canAdjustAmount" class="action-bar">
        <button
          v-if="primaryAction"
          class="action-btn primary"
          @tap="primaryAction.run"
        >
          {{ primaryAction.label }}
        </button>
        <button v-if="canAdjustAmount" class="action-btn ghost" @tap="openAmountPanel">改价</button>
      </view>
      <view v-else-if="stageHint" class="stage-hint">{{ stageHint }}</view>

      <!-- 订单信息（2026-11-02）：预约制作日是排产、备料的依据，
           以前只有后台订单列表能看到，点进详情反而查不到 -->
      <view class="card order-info-card">
        <view class="card-title">
          订单信息
          <text class="card-note">预约制作日由顾客选择</text>
        </view>
        <view class="kv">
          <text class="kv-key">预约制作日</text>
          <text class="kv-value production-date" :class="{ muted: !order.targetProductionDate }">
            {{ formatProductionDateLabel(order.targetProductionDate) }}
          </text>
          <!-- 管理员改期（2026-11-08）：采购一开始就锁死，和后台保持一致 -->
          <picker
            v-if="canEditProductionDate"
            class="production-date-picker"
            mode="date"
            :value="productionDatePickerState.selectedDate"
            :start="productionDatePickerState.minDate"
            @change="onProductionDateSelected"
          >
            <text class="kv-action">改期</text>
          </picker>
        </view>
        <view v-if="order.createdAt" class="kv">
          <text class="kv-key">下单时间</text>
          <text class="kv-value">{{ formatDateTime(order.createdAt) }}</text>
        </view>
      </view>

      <!-- 退款信息（2026-12-04）：整单退款不改订单状态，售后卡不会出现，
           这块补上「退了多少钱、什么时候退的」，否则详情页也看不出退过款 -->
      <view v-if="!isAftersale && totalRefundedAmount > 0" class="aftersale-card">
        <view class="aftersale-head">
          <text class="aftersale-title">退款</text>
          <text class="aftersale-state settled">
            {{ fullyRefunded ? '已全额退回' : '部分退回' }}
          </text>
        </view>
        <view class="aftersale-row">
          <text class="aftersale-k">已退</text>
          <text class="aftersale-v">
            ¥{{ formatAmount(totalRefundedAmount) }} / 实付 ¥{{ formatAmount(order.amountTotal || order.totalAmount) }}
          </text>
        </view>
        <view v-if="order.refundStatus?.successTime" class="aftersale-row">
          <text class="aftersale-k">时间</text>
          <text class="aftersale-v">{{ formatDateTime(order.refundStatus.successTime) }}</text>
        </view>
        <view v-if="refundRecordSummary" class="aftersale-row">
          <text class="aftersale-k">渠道</text>
          <text class="aftersale-v">{{ refundRecordSummary }}</text>
        </view>
      </view>

      <!-- 售后信息：以前只有顶部变红，为什么退、到哪一步都看不到 -->
      <view v-if="isAftersale" class="aftersale-card">
        <view class="aftersale-head">
          <text class="aftersale-title">售后信息</text>
          <text class="aftersale-state" :class="{ settled: refundSucceeded }">
            {{ refundSucceeded ? '已退款' : '处理中' }}
          </text>
        </view>
        <view class="aftersale-row">
          <text class="aftersale-k">类型</text>
          <text class="aftersale-v">{{ aftersaleTypeLabel }}</text>
        </view>
        <view v-if="order.aftersaleReason" class="aftersale-row">
          <text class="aftersale-k">理由</text>
          <text class="aftersale-v">{{ order.aftersaleReason }}</text>
        </view>
        <view v-if="order.aftersaleSince" class="aftersale-row">
          <text class="aftersale-k">提交</text>
          <text class="aftersale-v">{{ formatDateTime(order.aftersaleSince) }}</text>
        </view>
        <view v-if="aftersaleScopeLabel" class="aftersale-row">
          <text class="aftersale-k">涉及</text>
          <text class="aftersale-v">{{ aftersaleScopeLabel }}</text>
        </view>
        <view v-if="order.refundSummary && order.refundSummary.totalRefunded > 0" class="aftersale-row">
          <text class="aftersale-k">退款</text>
          <text class="aftersale-v">
            已退 ¥{{ formatAmount(order.refundSummary.totalRefunded) }} · 剩余可退 ¥{{ formatAmount(order.refundSummary.remainingRefundable) }}
          </text>
        </view>
        <view v-else-if="refundRecordSummary" class="aftersale-row">
          <text class="aftersale-k">退款</text>
          <text class="aftersale-v">{{ refundRecordSummary }}</text>
        </view>
        <view class="aftersale-resolve-actions">
          <button
            v-if="
              canShowStaffAftersaleReship({
                isAdmin: isAdminUser,
                orderType: order.type,
                orderStatus: order.status,
                aftersaleType: order.aftersaleType,
                shippedAt: order.shippedAt,
              })
            "
            class="aftersale-action-btn aftersale-action-btn--primary"
            :disabled="reshippingTastingPack"
            @tap="handleAftersaleReshipTastingPack"
          >
            {{ reshippingTastingPack ? '创建补发单中...' : '免费补发（0 元补发单）' }}
          </button>
          <button
            v-if="order.type !== 'TASTING_PACK' && order.aftersaleType === 'REMAKE'"
            class="aftersale-action-btn aftersale-action-btn--primary"
            @tap="openStaffAftersaleModal('remade')"
          >
            安排重做（支持局部）
          </button>
          <button
            v-if="isAdminUser && order.aftersaleType === 'REFUND'"
            class="aftersale-action-btn aftersale-action-btn--danger"
            @tap="openStaffAftersaleModal('refunded')"
          >
            审核退款（支持局部）
          </button>
          <button
            v-if="isAdminUser || order.aftersaleType !== 'REFUND'"
            class="aftersale-action-btn"
            @tap="openStaffAftersaleModal('resolved')"
          >
            驳回/结案
          </button>
          <text
            v-else
            style="font-size: 24rpx; color: #8c6b3f;"
          >
            退款申请仅管理员可审核处理
          </text>
        </view>
      </view>

      <!-- 已取消：整单作废，别照着做 -->
      <view v-if="isCancelled" class="voided-bar">
        <text class="voided-title">本单已取消</text>
        <text class="voided-reason">{{ order.cancellationReason || '未填写取消原因' }}</text>
      </view>

      <!-- 物流：发了货才有，客服随时能念给顾客 -->
      <view v-if="shippingInfoVisible" class="card">
        <view class="card-title">
          物流
          <text v-if="shipment && shipment.packages.length > 1" class="ship-tag">
            {{ shipment.packages.length }} 个包裹
          </text>
        </view>

        <!-- 合并 / 拆包：逐个包裹列出来（2026-11-07） -->
        <block v-if="shipment && shipment.packages.length">
          <view v-for="pkg in shipment.packages" :key="pkg.id" class="ship-pkg-row">
            <view class="ship-pkg-main">
              <text class="ship-pkg-label">包裹 {{ pkg.sortOrder }} · {{ carrierNameOf(pkg.carrierCode) }}</text>
              <text class="ship-no">{{ pkg.trackingNumber }}</text>
            </view>
            <view class="ship-pkg-right">
              <text class="ship-pkg-fee">¥{{ formatAmount(pkg.actualShippingFee) }}</text>
              <text v-if="canEditActualShippingFee" class="ship-fee-edit" @tap.stop="openFeePanel(pkg)">改</text>
            </view>
          </view>
          <view class="ship-share-row">
            <text>本单承担运费</text>
            <text class="ship-share-value">
              ¥{{ formatAmount(shipmentOrderShare !== null ? shipmentOrderShare : order.actualShippingFee) }}
            </text>
          </view>
        </block>

        <!-- 老订单：只有一个单号，保持原样 -->
        <block v-else>
          <view class="ship-row">
            <view class="ship-main">
              <text class="ship-carrier">{{ carrierLabel }}</text>
              <text class="ship-no">{{ order.trackingNumber }}</text>
            </view>
            <text class="ship-copy" @tap="copyTrackingNumber">复制单号</text>
          </view>
          <view class="ship-meta">
            <text v-if="order.shippedAt">{{ formatDateTime(order.shippedAt) }} 已交快递</text>
            <text v-else-if="estimatedShippingText">预计 {{ estimatedShippingText }} 发货</text>
            <view v-if="typeof order.actualShippingFee === 'number'" class="ship-fee">
              <text>实际运费 ¥{{ formatAmount(order.actualShippingFee) }}</text>
              <text v-if="canEditActualShippingFee" class="ship-fee-edit" @tap.stop="openFeePanel()">改运费</text>
            </view>
          </view>
        </block>
      </view>

      <!-- 商品与用量 -->
      <view v-if="firstOrderItem" class="card" :class="{ 'card-voided': isCancelled }">
        <view class="card-title">商品与用量</view>
        <view class="product">
          <view class="product-info">
            <!-- 订单存的是下单那一版；旁边给一个去「最新版」的入口，
                 员工核对后来改了什么不用再翻食谱管理（2026-11-14） -->
            <view class="product-name-row">
              <text class="product-name">{{ firstOrderItem.recipeSnapshot?.name || '自定义食谱' }}</text>
              <text
                v-if="latestRecipeEntryVisible(firstOrderItem)"
                class="latest-recipe-link"
                @tap.stop="openLatestRecipe(firstOrderItem)"
              >
                最新版 ›
              </text>
            </view>
            <view class="product-for">
              <text>{{ dogLine }}</text>
              <text
                v-if="canSwitchDog"
                class="dog-switch-link"
                @tap="openDogSwitcher"
              >
                切换狗狗 ›
              </text>
            </view>
            <view class="specs">
              <text class="spec">{{ formatPackagePlan(firstOrderItem) }}</text>
              <text v-if="firstOrderItem.dailyIntakeG" class="spec">
                每日 {{ formatGrams(firstOrderItem.dailyIntakeG) }}
              </text>
              <!-- 总净重跟规格同一行、同一种写法（2026-10-31 老板要求） -->
              <text class="spec">总净重 {{ formatGrams(totalQuantityG) }}</text>
            </view>
            <!-- 顾客下单时自己填的备注：客服与制作都要看得到 -->
            <view v-if="customerNoteText" class="customer-note">
              <text class="customer-note-label">顾客备注</text>
              <text class="customer-note-text">{{ customerNoteText }}</text>
            </view>
          </view>
        </view>

        <!-- 一单一道食谱时，上面那张商品卡已经写全了，不再重复一遍 -->
        <view
          v-if="orderItems.length === 1 && canEditPackagePlan && firstOrderItem.id"
          class="inline-actions"
        >
          <button class="mini-inline-btn" @tap="openPackagePanel(firstOrderItem)">修改订单规格</button>
        </view>

        <view v-if="orderItems.length > 1" class="usage-list">
        <view v-for="item in orderItems" :key="item.id || item.recipeSnapshot?.id" class="usage-item">
          <view class="usage-item-head">
            <view class="usage-item-title-wrap">
              <text class="usage-item-title">{{ item.recipeSnapshot?.name || '自定义食谱' }}</text>
              <text v-if="item.discountTag" class="usage-discount-tag">已享{{ item.discountTag }}</text>
              <text v-if="isStaffAftersaleItem(item.id)" class="usage-problem-tag">问题食谱</text>
              <text v-if="isStaffItemRemade(item.id)" class="usage-remade-tag">已重做</text>
            </view>
            <text
              v-if="latestRecipeEntryVisible(item)"
              class="latest-recipe-link"
              @tap.stop="openLatestRecipe(item)"
            >
              最新版 ›
            </text>
          </view>
          <text class="usage-item-meta">
            {{ item.dog?.name || '未绑定狗狗' }} · {{ formatGrams(item.quantityG) }} · {{ formatPackagePlan(item) }}
            <text v-if="item.itemDisplayTotal !== undefined && item.itemDisplayTotal !== null">
              · 实付 ¥{{ formatAmount(item.itemDisplayTotal) }}
            </text>
          </text>
          <text v-if="item.cookingMethod || item.vacuumBagSpec" class="usage-item-meta">
            {{ formatPreparation(item) }}
          </text>
          <button
            v-if="canEditPackagePlan && item.id"
            class="mini-inline-btn"
            @tap="openPackagePanel(item)"
          >
            修改订单规格
          </button>
        </view>
        </view>

        <view v-if="ingredientUsageRows.length" class="ingredient-summary">
          <text class="ingredient-title">原料汇总</text>
          <view v-for="row in ingredientUsageRows" :key="row.key" class="ingredient-row">
            <text class="ingredient-name">{{ row.name }}</text>
            <text class="ingredient-type">{{ row.typeLabel }}</text>
            <text class="ingredient-amount">{{ row.amountLabel }}</text>
          </view>
        </view>
      </view>

      <!-- 顾客与收货 -->
      <view class="card">
        <view class="card-title">顾客与收货</view>
        <view class="kv">
          <text class="kv-key">顾客</text>
          <text class="kv-value">
            {{ orderCustomerName || '未记录顾客' }}
            <text v-if="orderCustomerPhone" class="kv-sub">{{ formatPhoneForStaffOrder(orderCustomerPhone) }}</text>
          </text>
        </view>
        <view class="kv">
          <text class="kv-key">收货</text>
          <text v-if="order.isSelfUse" class="kv-value self-use-shipping-note">
            内部自用免邮寄，无需收货地址
          </text>
          <text v-else-if="order.address" class="kv-value">
            {{ order.address.recipientName }}
            <text class="kv-sub">{{ formatPhoneForStaffOrder(getOrderAddressPhone(order.address)) }}</text>
            {{ getOrderAddressRegionText(order.address) }} {{ getOrderAddressDetail(order.address) }}
          </text>
          <text v-else class="kv-value muted">暂未录入收货地址</text>
        </view>

        <view v-if="canEditAddress && !order.isSelfUse" class="address-actions">
          <button v-if="order.address" class="address-action-btn secondary" @tap="copyFullAddress">复制地址</button>
          <button class="address-action-btn secondary" @tap="openAddressSelect">
            {{ order.address ? '更换地址' : '选择已有地址' }}
          </button>
          <button class="address-action-btn primary" @tap="openCreateAddressForm">录入新地址</button>
          <button v-if="order.address" class="address-action-btn secondary" @tap="openEditAddressForm">
            编辑地址
          </button>
        </view>
        <text v-else-if="!order.isSelfUse" class="address-lock-hint">{{ addressLockHint }}</text>
      </view>

      <!-- 费用：商品 / 运费 / 实收，账要算得平 -->
      <view class="card">
        <view class="card-title">
          费用
          <text class="card-note">{{ paymentMethodLabel }}</text>
        </view>
        <view class="fee">
          <text class="fee-key">商品</text>
          <text class="fee-value">¥{{ formatAmount(productAmount) }}</text>
        </view>
        <view class="fee">
          <text class="fee-key">运费</text>
          <text class="fee-value">¥{{ formatAmount(order.amountShipping) }}</text>
        </view>
        <view class="fee total">
          <!-- 退过款时这一行是「退款前的实付」，下面两行才是退完后的账 -->
          <text class="fee-key">{{ totalRefundedAmount > 0 ? '实付' : '实收' }}</text>
          <text class="fee-value">¥{{ formatAmount(order.totalAmount || order.amountTotal) }}</text>
        </view>
        <!-- 退款（2026-12-04）：退款不改订单金额，这里必须把已退和退款后实收写清楚，
             否则「实收」永远是退款前的数，对不上微信账单 -->
        <view v-if="totalRefundedAmount > 0" class="fee refunded">
          <text class="fee-key">已退</text>
          <text class="fee-value refunded">-¥{{ formatAmount(totalRefundedAmount) }}</text>
        </view>
        <view v-if="totalRefundedAmount > 0" class="fee total">
          <text class="fee-key">退款后实收</text>
          <text class="fee-value">¥{{ formatAmount(netPaidAmount) }}</text>
        </view>
      </view>

      <!-- 成品调整（2026-10-31）：生产结算后的缺口/余量，员工录一笔给顾客看的退款/补款 -->
      <view v-if="settlementAdjustmentVisible" class="card settlement-card">
        <view class="card-title">
          成品调整
          <text class="card-note">生产结算后</text>
        </view>

        <view class="settlement-metrics">
          <view class="settlement-metric">
            <text class="settlement-metric-label">计划成品</text>
            <text class="settlement-metric-value">
              {{ Math.round(financialSummary?.latestSettlement?.plannedOutputG || 0) }}g
            </text>
          </view>
          <view class="settlement-metric">
            <text class="settlement-metric-label">实际成品</text>
            <text class="settlement-metric-value">
              {{ Math.round(financialSummary?.latestSettlement?.actualOutputG || 0) }}g
            </text>
          </view>
          <view class="settlement-metric">
            <text class="settlement-metric-label">{{ settlementShortageG > 0 ? '缺口' : '余量' }}</text>
            <text class="settlement-metric-value" :class="{ warning: settlementShortageG > 0 }">
              {{ settlementShortageG > 0 ? settlementShortageG : settlementSurplusG }}g
            </text>
          </view>
        </view>

        <text class="settlement-hint">{{ settlementHint }}</text>

        <view v-if="settlementAdjustments.length" class="settlement-list">
          <view
            v-for="adjustment in settlementAdjustments"
            :key="adjustment.id"
            class="settlement-item"
          >
            <view class="settlement-item-main">
              <text class="settlement-item-reason">{{ adjustment.reason }}</text>
              <text class="settlement-item-meta">
                {{ settlementStatusText(adjustment.status) }}
                · {{ settlementSourceText(adjustment.createdBy) }}
                · {{ adjustment.visibleToCustomer ? '顾客可见' : '仅内部' }}
              </text>
            </view>
            <view class="settlement-item-side">
              <text
                class="settlement-item-amount"
                :class="{ refund: adjustment.amount < 0, extra: adjustment.amount > 0 }"
              >
                {{ settlementAmountText(adjustment.amount) }}
              </text>
              <button
                v-if="isAdminUser && adjustment.status === 'PENDING'"
                class="settlement-mark-btn"
                :disabled="markingSettlementAdjustmentId === adjustment.id"
                @tap="markSettlementAdjustmentHandled(adjustment)"
              >
                {{ markingSettlementAdjustmentId === adjustment.id ? '处理中...' : '标记已处理' }}
              </button>
            </view>
          </view>
        </view>

        <view v-if="!settlementFormVisible" class="settlement-actions">
          <button
            class="address-action-btn primary"
            :disabled="loadingFinancialSummary"
            @tap="openSettlementAdjustmentForm"
          >
            录入成品调整
          </button>
        </view>

        <view v-else class="settlement-form">
          <view class="settlement-type-row">
            <button
              class="settlement-type-btn"
              :class="{ active: settlementAdjustmentType === 'REFUND' }"
              @tap="settlementAdjustmentType = 'REFUND'"
            >
              退款
            </button>
            <button
              class="settlement-type-btn"
              :class="{ active: settlementAdjustmentType === 'EXTRA_PAYMENT' }"
              @tap="settlementAdjustmentType = 'EXTRA_PAYMENT'"
            >
              补收
            </button>
          </view>
          <view class="form-item">
            <text class="form-label">金额（元）</text>
            <input
              class="form-input"
              v-model="settlementAmountDraft"
              type="digit"
              placeholder="退款/补收都填正数"
            />
          </view>
          <view class="form-item">
            <text class="form-label">原因（顾客可见时会给顾客看）</text>
            <textarea
              class="form-textarea"
              v-model="settlementReasonDraft"
              maxlength="200"
              placeholder="例如：成品缺口 120g，退差价"
            />
          </view>
          <view class="settlement-visible-row">
            <text class="form-label">顾客可见</text>
            <switch
              :checked="settlementVisibleToCustomer"
              color="#1e3a2f"
              @change="onSettlementVisibleChange"
            />
          </view>
          <text class="address-lock-hint">
            这里只记账，不会直接退钱；退款仍走原退款流程。提交后顾客端会出现「成品调整」。
          </text>
          <view class="settlement-form-actions">
            <button
              class="address-action-btn secondary"
              :disabled="savingSettlementAdjustment"
              @tap="closeSettlementAdjustmentForm"
            >
              取消
            </button>
            <button
              class="address-action-btn primary"
              :disabled="savingSettlementAdjustment"
              @tap="saveSettlementAdjustment"
            >
              {{ savingSettlementAdjustment ? '提交中...' : '提交' }}
            </button>
          </view>
        </view>
      </view>

      <!-- 管理员备注：只在开产前有用；开产后制作单已经带走了备注 -->
      <view v-if="remarkVisible" class="card">
        <view class="card-title">
          管理员备注
          <text class="card-note">仅员工可见</text>
        </view>
        <textarea
          v-model="remarkDraft"
          class="remark-textarea"
          maxlength="200"
          placeholder="填写分装要求、制作顺序、特殊提醒"
        />
        <view class="remark-meta">
          <text class="remark-hint">会同步到生产制作单和打印版</text>
          <text class="remark-count">{{ remarkDraft.length }}/200</text>
        </view>
        <view class="remark-actions">
          <button
            class="remark-btn secondary"
            :disabled="savingAdminRemark || !canClearAdminRemark"
            @tap="clearAdminRemark"
          >
            清空
          </button>
          <button
            class="remark-btn primary"
            :disabled="savingAdminRemark || !isAdminRemarkDirty"
            @tap="saveAdminRemark"
          >
            {{ savingAdminRemark ? '保存中...' : '保存备注' }}
          </button>
        </view>
      </view>

      <!-- 备餐图 -->
      <view v-if="hasProductionPhotos" class="card">
        <view class="card-title-row">
          <view class="card-title compact">备餐图</view>
          <button
            v-if="shareToken"
            class="address-action-btn secondary photo-share-btn"
            open-type="share"
            data-share-type="photos"
          >
            一键分享
          </button>
        </view>
        <text v-if="order.productionPhotos?.uploadedAt" class="section-subtitle">
          上传时间：{{ formatDateTime(order.productionPhotos.uploadedAt) }}
        </text>
        <view class="production-photo-grid">
          <image
            v-for="(photo, index) in order.productionPhotos?.photos || []"
            :key="`${photo}-${index}`"
            class="production-photo"
            :src="normalizeImageUrl(photo)"
            mode="aspectFill"
            @tap="previewProductionPhoto(index)"
          />
        </view>
      </view>

      <!-- 线下退款登记（2026-11-19）：钱从个人账户退回，微信原路退款退不了 -->
      <view v-if="canRegisterOfflineRefund" class="card offline-refund-card">
        <view class="card-title">
          线下退款
          <text class="card-note">登记后按退款日冲减收入</text>
        </view>
        <view class="offline-refund-summary">
          <text>已登记退款合计 ¥{{ formatAmount(offlineRefundTotal) }}</text>
          <text class="offline-refund-summary-sep">/ 实收 ¥{{ formatAmount(order.amountTotal) }}</text>
        </view>
        <view v-if="loadingOfflineRefunds" class="offline-refund-empty">加载中...</view>
        <view v-else-if="offlineRefunds.length" class="offline-refund-list">
          <view
            v-for="item in offlineRefunds"
            :key="item.id"
            class="offline-refund-row"
          >
            <text class="offline-refund-date">{{ item.refundedAt }}</text>
            <text class="offline-refund-method">{{ offlineRefundMethodLabel(item.method) }}</text>
            <text class="offline-refund-amount">-¥{{ formatAmount(item.amount) }}</text>
          </view>
        </view>
        <view v-else class="offline-refund-empty">还没有登记过线下退款</view>
        <button
          class="address-action-btn primary full offline-refund-entry"
          :disabled="offlineRefundRemaining <= 0"
          @tap="openOfflineRefundPanel"
        >
          {{ offlineRefundRemaining > 0 ? '登记线下退款' : '已退满' }}
        </button>
      </view>

      <!-- 退款处理中硬锁提示（员工与管理员均可见，防止误发） -->
      <view
        v-if="order && order.status !== 'CANCELLED' && isOrderRefundProcessing"
        class="admin-danger-card"
      >
        <view class="refund-processing-notice">
          <text>退款处理中 · 到账后自动取消（期间禁止发货）</text>
        </view>
      </view>

      <view
        v-if="isAdminUser && order && order.type === 'TASTING_PACK' && order.shippedAt && ['SHIPPED', 'COMPLETED'].includes(order.status)"
        class="admin-danger-card"
      >
        <button
          class="address-action-btn primary full"
          :disabled="reshippingTastingPack"
          @tap="handleReshipTastingPack"
        >
          {{ reshippingTastingPack ? '创建补发单中...' : '免费补发（0 元补发单）' }}
        </button>
      </view>

      <!-- 危险操作：管理员取消订单 / 退款不该跟日常动作并排 -->
      <view
        v-if="isAdminUser && order && order.status !== 'CANCELLED' && !isOrderRefundProcessing"
        class="admin-danger-card"
      >
        <button
          v-if="canAdminCancelOrder"
          class="admin-cancel-btn"
          :disabled="cancellingOrder"
          @tap="openAdminCancelDrawer"
        >
          {{ cancelButtonLabel }}
        </button>
        <view v-else-if="cancelLockNotice" class="cancel-lock-notice">
          <text>{{ cancelLockNotice }}</text>
        </view>
      </view>

      <view v-if="canAdminRefund && primaryAction?.key !== 'refund'" class="danger-zone">
        <text class="danger-btn" @tap="adminRefundOrder">退款 / 退差价</text>
      </view>
    </view>

    <AdminCancelOrderDrawer
      v-if="order"
      :visible="cancelDrawerVisible"
      :preview="cancelPreview"
      :order-meta="cancelOrderMeta"
      :submitting="cancellingOrder"
      @close="cancelDrawerVisible = false"
      @confirm="submitAdminCancelOrder"
    />

    <!-- 错误状态 -->
    <view v-else class="error-state">
      <text class="error-icon">❌</text>
      <text class="error-text">订单加载失败</text>
      <button class="retry-btn" @tap="loadOrderDetail">重试</button>
    </view>

    <view v-if="addressSelectVisible" class="modal-mask" @tap="closeAddressSelect">
      <view class="modal-panel" @tap.stop>
        <view class="modal-header">
          <text class="modal-title">选择已有地址</text>
          <text class="modal-close" @tap="closeAddressSelect">×</text>
        </view>
        <view v-if="addressLoading" class="modal-loading">加载中...</view>
        <view v-else-if="customerAddresses.length === 0" class="modal-empty">
          <text>该客户暂无地址</text>
          <button class="address-action-btn primary" @tap="openCreateAddressFormFromSelect">录入新地址</button>
        </view>
        <view v-else class="address-select-list">
          <view v-if="dogMatchedAddresses.length" class="address-option-group">
            <text class="address-group-title">该狗狗常用地址</text>
            <view
              v-for="address in dogMatchedAddresses"
              :key="address.id"
              class="address-select-item"
              @tap="selectCustomerAddress(address)"
            >
              <view class="address-header">
                <text class="recipient-name">{{ address.recipientName }}</text>
                <text class="recipient-phone">{{ formatPhoneForStaffOrder(address.phone) }}</text>
                <text class="default-tag">用过{{ address.dogAddressUsageCount || 1 }}次</text>
                <text v-if="address.isDefault" class="default-tag">默认</text>
              </view>
              <text class="address-text">{{ formatRegionText(address.region) }} {{ address.detail }}</text>
              <text v-if="address.dogAddressLastUsedAt" class="address-meta">
                最近使用：{{ formatDateTime(address.dogAddressLastUsedAt) }}
              </text>
            </view>
          </view>
          <view v-if="otherCustomerAddresses.length" class="address-option-group">
            <text class="address-group-title">客户其他地址</text>
            <view
              v-for="address in otherCustomerAddresses"
              :key="address.id"
              class="address-select-item"
              @tap="selectCustomerAddress(address)"
            >
              <view class="address-header">
                <text class="recipient-name">{{ address.recipientName }}</text>
                <text class="recipient-phone">{{ formatPhoneForStaffOrder(address.phone) }}</text>
                <text v-if="address.isDefault" class="default-tag">默认</text>
              </view>
              <text class="address-text">{{ formatRegionText(address.region) }} {{ address.detail }}</text>
            </view>
          </view>
          <button class="address-action-btn primary full" @tap="openCreateAddressFormFromSelect">录入新地址</button>
        </view>
      </view>
    </view>

    <view v-if="addressFormVisible" class="modal-mask" @tap="closeAddressForm">
      <view class="modal-panel address-form-panel" @tap.stop>
        <view class="modal-header">
          <text class="modal-title">{{ addressFormMode === 'edit' ? '编辑地址' : '录入新地址' }}</text>
          <text class="modal-close" @tap="closeAddressForm">×</text>
        </view>
        <view class="form-item">
          <text class="form-label">收货人姓名</text>
          <input class="form-input" v-model="addressForm.recipientName" placeholder="请输入收货人姓名" />
        </view>
        <view class="form-item">
          <text class="form-label">手机号</text>
          <input class="form-input" v-model="addressForm.phone" type="number" placeholder="请输入手机号" />
        </view>
        <view class="form-item">
          <text class="form-label">所在地区</text>
          <picker mode="region" :value="addressRegionValue" @change="onAddressRegionChange">
            <view class="form-picker">
              <text v-if="addressRegionText">{{ addressRegionText }}</text>
              <text v-else class="form-placeholder">请选择省/市/区</text>
              <text class="picker-arrow">▼</text>
            </view>
          </picker>
        </view>
        <view class="form-item">
          <text class="form-label">详细地址</text>
          <textarea class="form-textarea" v-model="addressForm.detail" placeholder="请输入详细地址" />
        </view>
        <view class="form-switch-row">
          <text class="form-label">设为默认地址</text>
          <switch :checked="addressForm.isDefault" @change="onAddressDefaultChange" />
        </view>
        <button class="address-save-btn" :disabled="savingAddress" @tap="saveAddressForm">
          {{ savingAddress ? '保存中...' : '保存地址' }}
        </button>
      </view>
    </view>

    <!-- 发货抽屉（2026-11-10 抽成组件）：详情页和订单中心列表共用同一份，
         免得两套发货流程各自长歪 -->
    <StaffShipDrawer
      v-if="order"
      :visible="showShippingModal"
      :order-id="order.id"
      :customer-name="orderCustomerName"
      :customer-phone="orderCustomerPhone"
      :dog-summary="shipDogSummary"
      :address="order.address"
      :initial-tracking-number="order.trackingNumber || ''"
      :initial-actual-shipping-fee="typeof order.actualShippingFee === 'number' ? order.actualShippingFee : null"
      :initial-carrier-code="order.carrierCode || ''"
      :cover-image-url="order.firstItem?.recipeSnapshot?.coverImageUrl || ''"
      allow-address-fix
      @close="showShippingModal = false"
      @shipped="onShipped"
      @fix-address="onFixAddress"
    />

    <!-- 员工端多食谱局部售后处理弹窗 -->
    <view v-if="staffAftersaleModalVisible" class="modal-mask" @tap="closeStaffAftersaleModal">
      <view class="modal-panel" @tap.stop>
        <view class="modal-header">
          <text class="modal-title">{{ staffAftersaleModalTitle }}</text>
          <text class="modal-close" @tap="closeStaffAftersaleModal">×</text>
        </view>

        <view
          v-if="staffAftersaleForm.resolutionType !== 'resolved' && orderItems.length > 1"
          class="form-item"
        >
          <text class="form-label">选择涉及食谱</text>
          <view class="staff-af-items">
            <view
              v-for="item in orderItems"
              :key="item.id"
              class="staff-af-item"
              :class="{
                'is-selected': staffAftersaleForm.orderItemIds.includes(String(item.id || '')),
                'is-disabled': staffAftersaleForm.resolutionType === 'remade' && isStaffItemRemade(item.id),
              }"
              @tap="toggleStaffAftersaleItem(item)"
            >
              <view class="staff-af-check">
                <text v-if="staffAftersaleForm.orderItemIds.includes(String(item.id || ''))">✓</text>
              </view>
              <view class="staff-af-info">
                <text class="staff-af-name">
                  {{ item.recipeSnapshot?.name || '鲜食食谱' }}
                  <text v-if="isStaffAftersaleItem(item.id)" class="usage-problem-tag">顾客勾选</text>
                  <text v-if="isStaffItemRemade(item.id)" class="usage-remade-tag">已重做</text>
                </text>
                <text class="staff-af-meta">
                  {{ formatGrams(item.quantityG) }} · {{ item.packageCount }}袋
                  <text v-if="item.itemDisplayTotal !== undefined && item.itemDisplayTotal !== null">
                    · 实付 ¥{{ formatAmount(item.itemDisplayTotal) }}
                  </text>
                </text>
              </view>
            </view>
          </view>
        </view>

        <view v-if="staffAftersaleForm.resolutionType === 'remade'" class="form-item">
          <text class="form-label">重做制作日期</text>
          <picker
            mode="date"
            :value="staffAftersaleForm.targetProductionDate"
            @change="onStaffRemakeDateChange"
          >
            <view class="form-input">{{ staffAftersaleForm.targetProductionDate || '请选择日期' }}</view>
          </picker>
        </view>

        <view v-if="staffAftersaleForm.resolutionType === 'refunded'" class="form-item">
          <text class="form-label">
            本次退款金额（剩余可退 ¥{{ formatAmount(staffRemainingRefundable) }}）
          </text>
          <input
            v-model="staffAftersaleForm.refundAmountText"
            class="form-input"
            type="digit"
            placeholder="请输入退款金额"
          />
        </view>

        <view class="form-item">
          <text class="form-label">处理备注</text>
          <textarea
            v-model="staffAftersaleForm.adminNote"
            class="form-textarea"
            placeholder="请输入处理说明"
          />
        </view>

        <button
          class="address-save-btn"
          :disabled="submittingStaffAftersale"
          @tap="submitStaffAftersaleResolve"
        >
          {{ submittingStaffAftersale ? '提交中...' : '确认提交' }}
        </button>
      </view>
    </view>

    <!-- 改实际运费（2026-11-07）：发货那一刻填错了，只有这里能救 -->
    <view v-if="feeVisible" class="modal-mask" @tap="closeFeePanel">
      <view class="modal-panel" @tap.stop>
        <view class="modal-header">
          <text class="modal-title">修改实际运费</text>
          <text class="modal-close" @tap="closeFeePanel">×</text>
        </view>
        <view class="form-item">
          <text class="form-label">实际运费（元）</text>
          <input
            v-model="feeDraft"
            class="form-input"
            type="digit"
            placeholder="例如 12.50"
            :maxlength="8"
          />
        </view>
        <text class="address-lock-hint">
          只改内部这一笔成本记录：订单状态、顾客付款、发货通知、微信发货信息都不会变。
        </text>
        <button class="address-save-btn" :disabled="savingFee" @tap="saveShippingFee">
          {{ savingFee ? '保存中...' : '确认修改' }}
        </button>
      </view>
    </view>

    <view v-if="amountVisible" class="modal-mask" @tap="closeAmountPanel">
      <view class="modal-panel" @tap.stop>
        <view class="modal-header">
          <text class="modal-title">修改订单价格</text>
          <text class="modal-close" @tap="closeAmountPanel">×</text>
        </view>
        <view class="form-item">
          <text class="form-label">新的订单金额</text>
          <input class="form-input" v-model="amountDraft" type="digit" placeholder="请输入新金额" />
        </view>
        <view class="form-item">
          <text class="form-label">改价原因</text>
          <textarea class="form-textarea" v-model="amountReason" placeholder="例如客服协商优惠、手工减免" />
        </view>
        <text class="address-lock-hint">待支付订单、线下已支付未发货订单允许直接改价；微信已支付订单请走退款或退差价。</text>
        <button class="address-save-btn" :disabled="savingAmount" @tap="saveAmountAdjustment">
          {{ savingAmount ? '保存中...' : '确认改价' }}
        </button>
      </view>
    </view>

    <view v-if="packageVisible" class="modal-mask" @tap="closePackagePanel">
      <view class="modal-panel" @tap.stop>
        <view class="modal-header">
          <text class="modal-title">修改订单规格</text>
          <text class="modal-close" @tap="closePackagePanel">×</text>
        </view>
        <view class="package-total-row">
          <text class="address-lock-hint">原净重：{{ formatGrams(packageTargetQuantityG) }}</text>
          <text class="address-lock-hint">新规格合计：{{ formatGrams(packageDraftTotalG) }}</text>
        </view>
        <view class="package-row" v-for="(row, index) in packageRows" :key="index">
          <input class="package-input" v-model="row.packageSpecG" type="number" placeholder="克重" />
          <text class="package-separator">g ×</text>
          <input class="package-input" v-model="row.packageCount" type="number" placeholder="袋数" />
          <button class="package-remove-btn" :disabled="packageRows.length === 1" @tap="removePackageRow(index)">−</button>
        </view>
        <button class="address-action-btn secondary full" @tap="addPackageRow">新增分装规格</button>
        <text class="address-lock-hint">分装合计会作为新的订单总克重；未支付订单价格会同步更新，已支付订单只支持退差价，不向客户补收。</text>
        <button class="address-save-btn" :disabled="savingPackage" @tap="savePackagePlan">
          {{ savingPackage ? '保存中...' : '保存规格' }}
        </button>
      </view>
    </view>

    <view v-if="refundVisible" class="modal-mask" @tap="closeRefundPanel">
      <view class="modal-panel" @tap.stop>
        <view class="modal-header">
          <text class="modal-title">退款/退差价</text>
          <text class="modal-close" @tap="closeRefundPanel">×</text>
        </view>
        <view class="form-item">
          <text class="form-label">退款金额</text>
          <input class="form-input" v-model="refundAmountDraft" type="digit" placeholder="请输入退款或差价金额" />
        </view>
        <view class="form-item">
          <text class="form-label">退款原因</text>
          <textarea class="form-textarea" v-model="refundReason" placeholder="例如退差价、退货退款、客服协商退款" />
        </view>
        <text v-if="isLockedFreshFoodStage" class="address-lock-hint">
          进入采购后仅支持退差价（部分退款，累计已退须严格小于实付）；整单全额退款停单请走售后审批。
        </text>
        <text v-else class="address-lock-hint">
          确认后会调用微信原路退款；金额小于订单实付时即为退差价。
        </text>
        <!-- 全额退款停单（2026-12-04）：钱退满还让单子继续做，等于白做一单 -->
        <view v-if="refundStopsOrderAvailable" class="stop-order-row" @tap="cancelOrderOnRefund = !cancelOrderOnRefund">
          <text class="stop-order-check" :class="{ on: cancelOrderOnRefund }"></text>
          <text class="stop-order-label">同时取消这张订单（停止采购 / 生产 / 发货）</text>
        </view>
        <text v-if="refundStopsOrderAvailable" class="address-lock-hint">
          不勾的话，钱退完后这单仍会照常采购、生产和发货；已发货的订单只会退钱、不会取消。
        </text>
        <button class="address-save-btn" :disabled="savingRefund" @tap="saveRefundAdjustment">
          {{ savingRefund ? '提交中...' : '确认退款' }}
        </button>
      </view>
    </view>

    <view v-if="offlineRefundVisible" class="modal-mask" @tap="closeOfflineRefundPanel">
      <view class="modal-panel" @tap.stop>
        <view class="modal-header">
          <text class="modal-title">登记线下退款</text>
          <text class="modal-close" @tap="closeOfflineRefundPanel">×</text>
        </view>
        <view class="offline-refund-summary modal-summary">
          <text>已登记退款合计 ¥{{ formatAmount(offlineRefundTotal) }}</text>
          <text class="offline-refund-summary-sep">/ 实收 ¥{{ formatAmount(order?.amountTotal) }}</text>
        </view>
        <view class="form-item">
          <text class="form-label">本次退款金额（元）</text>
          <input
            class="form-input"
            v-model="offlineRefundAmount"
            type="digit"
            placeholder="请输入本次退款金额"
          />
          <text class="address-lock-hint">
            {{
              isLockedFreshFoodStage
                ? `进入采购后仅支持退差价（须严格小于 ¥${formatAmount(offlineRefundRemaining)}）；整单停单请走售后审批`
                : `最多还能退 ¥${formatAmount(offlineRefundRemaining)}`
            }}
          </text>
        </view>
        <view class="form-item">
          <text class="form-label">退款日期</text>
          <picker
            mode="date"
            :value="offlineRefundDate"
            :start="FINANCE_START_DATE"
            :end="offlineRefundMaxDate"
            @change="onOfflineRefundDateChange"
          >
            <view class="form-picker">
              <text>{{ offlineRefundDate || '请选择退款日期' }}</text>
              <text class="picker-arrow">›</text>
            </view>
          </picker>
          <text class="address-lock-hint">
            可选范围：{{ FINANCE_START_DATE }} ~ {{ offlineRefundMaxDate }}（起账日之前的退款不进账）
          </text>
        </view>
        <view class="form-item">
          <text class="form-label">退款方式</text>
          <view class="offline-refund-method-options">
            <text
              v-for="option in OFFLINE_REFUND_METHOD_OPTIONS"
              :key="option.value"
              class="offline-refund-method-option"
              :class="{ active: offlineRefundMethod === option.value }"
              @tap="offlineRefundMethod = option.value"
            >
              {{ option.label }}
            </text>
          </view>
        </view>
        <view class="form-item">
          <text class="form-label">退到哪个账户</text>
          <!-- 账户记住上次用的（与记一笔、代客下单共用同一个 storage） -->
          <AccountPicker v-model="offlineRefundAccount" />
        </view>
        <view class="form-item">
          <text class="form-label">备注（可留空）</text>
          <textarea
            class="form-textarea"
            v-model="offlineRefundNote"
            maxlength="200"
            placeholder="例如：顾客要求退部分餐费"
          />
        </view>
        <text class="address-lock-hint">
          登记只记账、不改订单状态；要取消订单仍走现有取消流程。线上支付的退款请走「退款 / 退差价」。
        </text>
        <button
          class="address-save-btn"
          :disabled="savingOfflineRefund"
          @tap="submitOfflineRefund"
        >
          {{ savingOfflineRefund ? '提交中...' : '确认登记' }}
        </button>
      </view>
    </view>

    <view v-if="dogSwitcherVisible" class="modal-mask" @tap="closeDogSwitcher">
      <view class="modal-panel" @tap.stop>
        <view class="modal-header">
          <text class="modal-title">切换订单狗狗</text>
          <text class="modal-close" @tap="closeDogSwitcher">×</text>
        </view>
        <view v-if="dogLoading" class="modal-loading">加载中...</view>
        <view v-else-if="customerDogs.length === 0" class="modal-empty">该客户暂无狗狗档案</view>
        <view v-else class="dog-option-list">
          <view
            v-for="dog in customerDogs"
            :key="dog.id"
            class="dog-option"
            :class="{ active: dog.id === currentDogId }"
            @tap="switchOrderDog(dog.id)"
          >
            <text class="dog-option-name">{{ dog.name }}</text>
            <text class="dog-option-meta">
              {{ dog.breedName || '未知品种' }} · {{ dog.currentWeightKg || dog.weightKg || '--' }}kg · {{ dog.mealsPerDay || '--' }}餐
            </text>
          </view>
        </view>
        <text class="address-lock-hint">切换后订单会绑定到新狗狗；如已支付，请同时确认规格和差价。</text>
      </view>
    </view>

    <view v-if="showShippingShareFallback" class="shipping-share-fallback">
      <text class="shipping-share-title">发货信息已保存</text>
      <text class="shipping-share-copy">如顾客未收到自动提醒，可手动转发物流与食用提醒。</text>
      <view class="shipping-share-actions">
        <button
          class="shipping-share-btn"
          open-type="share"
          data-share-type="shipping-notice"
        >
          转发给用户
        </button>
        <button class="shipping-share-cancel" @tap="showShippingShareFallback = false">稍后</button>
      </view>
    </view>
  </view>
</template>

<script setup lang="ts">
import { ref, computed, onMounted } from 'vue'
import { CARRIERS } from '../../constants/carriers'
import { FINANCE_START_DATE, isOfflinePaymentMethod } from '../../constants/finance'
import StaffShipDrawer from '../../components/shipping/StaffShipDrawer.vue'
import AccountPicker from '../../components/finance/AccountPicker.vue'
import { buildShipDogSummary } from '../../utils/order-ship'
import { resolveLatestRecipeId } from '../../utils/order-recipe-link'
import { onShareAppMessage } from '@dcloudio/uni-app'
import { request } from '../../utils/api'
import {
  canShowStaffAftersaleReship,
  canStaffRefundStopOrder,
} from '../../utils/tasting-pack-helpers'
import {
  adminCancelOrder,
  bindOrderCustomerAddress as bindExistingOrderAddress,
  confirmOfflinePayment,
  createOrderCustomerAddress,
  createOrderSettlementAdjustment,
  getAdminOrderCancelPreview,
  getAdminOrderFinancialSummary,
  listOrderCustomerDogs,
  listOrderCustomerAddresses,
  listOrderOfflineRefunds,
  registerOrderOfflineRefund,
  retryWechatRefund,
  switchOrderDog as switchExistingOrderDog,
  updateAdminOrderRemark,
  updateOrderCustomerAddress,
  updateOrderItemPackagePlan,
  updateOrderProductionDate,
  updateOrderSettlementAdjustmentStatus,
  updateStaffCustomerServiceAmount,
  type AdminCancelOrderPayload,
  type AdminOrderCancelPreview,
  type CustomerOrderFinancialSummary,
  type OrderOfflineRefund,
  type OrderOfflineRefundMethod,
  type OrderPackagePlanItem,
  type StaffOrderAddress,
  type StaffOrderDog,
} from '../../api/orders'
import AdminCancelOrderDrawer from '../../components/order/AdminCancelOrderDrawer.vue'
import {
  formatShanghaiDateOnly,
  formatShortDateTime,
  resolveProductionDatePickerState,
  shanghaiTodayText,
} from '../../utils/date'
import { normalizeImageUrl } from '../../utils/config'
import {
  getLastAccount,
  type FinanceAccountCode,
} from '../../utils/finance-account'
import {
  canAdminEditOrderProductionDate,
  checkProductionDateSelection,
  describeProductionDateUpdateError,
  formatProductionDateLabel,
} from '../../utils/order-production-date'
import {
  resolveOfflineRefundDefaultAmount,
  resolveOfflineRefundRemaining,
  sumOfflineRefundAmounts,
  validateOfflineRefundAmount,
  validateOfflineRefundDate,
} from '../../utils/offline-refund'

/** 线下退款方式（对应 `order_offline_refund.method`） */
const OFFLINE_REFUND_METHOD_OPTIONS: Array<{
  value: OrderOfflineRefundMethod
  label: string
}> = [
  { value: 'WECHAT', label: '微信' },
  { value: 'ALIPAY', label: '支付宝' },
  { value: 'CASH', label: '现金' },
  { value: 'OTHER', label: '其他' },
]

// 获取页面参数
const orderId = ref('')

onMounted(() => {
  const pages = getCurrentPages()
  const currentPage = pages[pages.length - 1] as any
  const options = currentPage.options || {}

  orderId.value = options.id || ''
  if (!orderId.value) return

  // 2026-11-11 起订单中心改成在列表里直接开发货抽屉了；
  // 这里保留 `action=ship`，给外部/老链接（比如客服发给员工的链接）用
  const autoShip = options.action === 'ship'
  loadOrderDetail().then(() => {
    if (autoShip && canShip.value) shipOrder()
  })
})

interface OrderDetail {
  id: string
  /** 新订单号（SK20261030-003）；老数据可能为空 */
  orderNo?: string | null
  status: string
  /** 订单类型；试吃装是现货，没有制作日期可改 */
  type?: string | null
  /** 顾客下单时预约的制作日期（当天零点）；老订单/现货单可能为空 */
  targetProductionDate?: string | null
  cancellationReason?: string | null
  /**
   * 微信原路退款（2026-12-04）：后端 `GET /admin/orders/:id` 现在会带上它。
   * 以前 DTO 里没有这个字段，详情页那段「已退款」判断从来没生效过。
   */
  refundStatus?: {
    success: boolean
    amount?: number
    status?: string
    statusText?: string | null
    successTime?: string | null
    createdAt?: string | null
  } | null
  totalAmount?: number
  amountTotal?: number
  amountShipping?: number
  /** 商品小计（不含运费）；费用明细要拆开算，不能拿总额冒充商品费 */
  amountProduct?: number
  aftersaleType?: string | null
  aftersaleReason?: string | null
  aftersaleSince?: string | null
  aftersaleOrderItemIds?: string[]
  remakeOrders?: Array<{
    id: string
    orderNo: string | null
    status: string
    remakeSourceOrderItemIds: string[]
    createdAt: string
  }>
  refundSummary?: {
    totalRefunded: number
    remainingRefundable: number
    refundCount: number
  } | null
  estimatedShippingDate?: string | null
  paymentRemainingSeconds?: number | null
  paymentDeadline?: string | null
  createdAt?: string
  paymentMethod?: string
  paymentStatus?: string | null
  paidAt?: string | null
  isSelfUse?: boolean
  noShippingRequired?: boolean
  customerName?: string
  customerPhone?: string
  adminRemark?: string | null
  customer?: {
    nickname?: string | null
    phone?: string | null
  } | null
  dogId?: string | null
  addressId?: string | null
  firstItem?: OrderItemDetail
  items?: OrderItemDetail[]
  pricingBreakdownSnapshot?: {
    ingredientDetails?: IngredientUsageDetail[]
  } | null
  trackingNumber?: string | null
  carrierCode?: string | null
  /** 实际运费（发货时录入，元）；老订单为 null */
  actualShippingFee?: number | null
  shippedAt?: string | null
  productionPhotos?: {
    unitId: string
    photos: string[]
    uploadedAt: string | null
  } | null
  address?: {
    id?: string
    recipientName: string
    phone?: string
    recipientPhone?: string
    region?: {
      province: string
      city: string
      district?: string
    }
    regionText: string
    detail?: string
    detailAddress: string
  }
}

interface OrderItemDetail {
  id?: string
  dogId?: string | null
  dog?: {
    id?: string
    name?: string
    breedName?: string
    weightKg?: number
    currentWeightKg?: number
    mealsPerDay?: number
    gender?: string
  }
  recipeSnapshot?: {
    id: string
    name: string
    version?: number
    coverImageUrl?: string | null
    items?: Array<{
      ingredient_id?: string
      name?: string
      ingredient_type?: string
    }>
  }
  quantityG?: number
  packageCount: number
  packageSpecG: number
  packagePlan?: Array<{ packageSpecG: number; packageCount: number }> | null
  dailyIntakeG?: number
  cookingMethod?: string | null
  customRequirements?: string | null
  vacuumBagSpec?: string | null
}

interface IngredientUsageDetail {
  ingredientId?: string
  name?: string
  type?: 'FOOD' | 'SUPPLEMENT' | 'PACKAGING' | string
  amount?: number
  netAmount?: number
  purchaseAmount?: number
  unit?: string
  procurementSkuName?: string
}

interface PackagePlanDraftRow {
  packageSpecG: string
  packageCount: string
}

const order = ref<OrderDetail | null>(null)
/**
 * 页面上显示/复制用的订单号（2026-10-30）。
 *
 * 以前这里显示的是 `order.id`（一串 uuid），顶部又显示 `id.slice(-8)`，
 * 同一个页面两个"订单号"，而且都**不是**新订单号 SK20261030-003 那种格式，
 * 员工照着念 / 复制给顾客全对不上。
 * 老订单没有 orderNo（历史数据），只能退回 id，不能显示空白。
 */
const displayOrderNo = computed(
  () => order.value?.orderNo || order.value?.id || '',
)
const loading = ref(false)
const customerAddresses = ref<StaffOrderAddress[]>([])
const customerDogs = ref<StaffOrderDog[]>([])
const addressSelectVisible = ref(false)
const addressFormVisible = ref(false)
const dogSwitcherVisible = ref(false)
const addressLoading = ref(false)
const dogLoading = ref(false)
const savingAddress = ref(false)
const switchingDog = ref(false)
const showShippingModal = ref(false)
/** 改实际运费（2026-11-07）：发出去之后才发现填错，只能在这里救 */
const feeVisible = ref(false)
const feeDraft = ref('')
const savingFee = ref(false)
/** 改的是哪个包裹（合并/拆包后，运费挂在包裹上）；空 = 老订单直接改订单 */
const feePackageId = ref('')
/** 这一单所在的那一票（合并 / 拆包）；老订单为 null */
const shipment = ref<any>(null)
const showShippingShareFallback = ref(false)
const shippedShareOrderId = ref('')
const shippedShareTitle = ref('Setar赛文的食堂 已发货')
const shippedShareImage = ref('')
const shareToken = ref('')
const shareTokenOrderId = ref('')
const sharePhotoImageUrl = ref('')
const sharePhotoSourceUrl = ref('')
const isPreparingSharePhotoImage = ref(false)
const remarkDraft = ref('')
const savingAdminRemark = ref(false)
const amountVisible = ref(false)
const amountDraft = ref('')
const amountReason = ref('')
const savingAmount = ref(false)
const packageVisible = ref(false)
const packageRows = ref<PackagePlanDraftRow[]>([])
const packageEditingItemId = ref('')
const packageTargetQuantityG = ref(0)
const savingPackage = ref(false)
const refundVisible = ref(false)
const refundAmountDraft = ref('')
const refundReason = ref('')
const savingRefund = ref(false)
/**
 * 退满整单时顺手停单（2026-12-04）：默认勾上。
 *
 * 退款不改订单状态，钱退完单子还会照常采购 / 生产 / 发货 ——
 * 老板实际遇到过：整单退了，单子还在采购里等着做。停单后采购、生产、
 * 发货都走不下去；已发货的单只退钱、不取消。
 */
const cancelOrderOnRefund = ref(true)
/** 线下退款登记（2026-11-19）：钱从个人账户退，微信原路退款接口退不了 */
const offlineRefundVisible = ref(false)
const offlineRefundAmount = ref('')
const offlineRefundDate = ref('')
const offlineRefundMethod = ref<OrderOfflineRefundMethod>('WECHAT')
/**
 * 钱从哪个账户退出去（2026-11-19 账户化）。
 *
 * 提交 `payerAccount`（后端可选，缺省沿用该订单的收款账户）：
 * 退款和收款记在同一个账户上，对账时才能看出这个账户的净流水。
 */
const offlineRefundAccount = ref<FinanceAccountCode>(getLastAccount())
const offlineRefundNote = ref('')
const offlineRefunds = ref<OrderOfflineRefund[]>([])
const loadingOfflineRefunds = ref(false)
const savingOfflineRefund = ref(false)
/** 成品调整（2026-10-31）：生产结算后的缺口/余量 → 顾客可见的退款/补款记录 */
const financialSummary = ref<CustomerOrderFinancialSummary | null>(null)
const loadingFinancialSummary = ref(false)
const settlementFormVisible = ref(false)
const settlementAdjustmentType = ref<'REFUND' | 'EXTRA_PAYMENT'>('REFUND')
const settlementAmountDraft = ref('')
const settlementReasonDraft = ref('')
const settlementVisibleToCustomer = ref(true)
const savingSettlementAdjustment = ref(false)
const markingSettlementAdjustmentId = ref('')
const settlementRequestId = ref('')
const addressFormMode = ref<'create' | 'edit'>('create')
const editingAddressId = ref('')
const addressRegionValue = ref<string[]>([])
// 承运商清单统一到 constants/carriers.ts（2026-11-10）：
// 原先这里只有 6 家、没有申通和邮政包裹，走申通寄的单没法正确记录。
const carriers = CARRIERS
const addressForm = ref({
  recipientName: '',
  phone: '',
  province: '',
  city: '',
  district: '',
  detail: '',
  isDefault: false,
})

// 计算状态渐变色
/**
 * 顶部配色只在 heroTone 里定（正常绿 / 售后红 / 已取消灰）。
 * 这里原先那张"七色彩虹"映射已删除 —— 员工记不住，也和订单列表的
 * "绿=鲜食"打架（2026-10-30）。
 */

// 操作权限判断
const canConfirmPayment = computed(() => {
  return isAdminUser.value && order.value && order.value.status === 'PENDING_PAYMENT'
})

/**
 * ⚠️ 2026-10-30 起本页不再用这两个：生产制作统一在工作台「生产管理」里开工。
 * 保留是为了后台以后要在这页加回来时不用重写接口调用。
 */
const canStartProduction = computed(() => {
  return order.value && (order.value.status === 'PAID' || order.value.status === 'PURCHASING')
})

/** 试吃装是现货：页面文案和进度都要按「不用生产」来说，别把人引去生产管理 */
const isTastingPack = computed(() => order.value?.type === 'TASTING_PACK')

const canShip = computed(() => {
  const o = order.value
  if (!o) return false
  if (isOrderRefundProcessing.value || o.isSelfUse) return false
  // 试吃装是现货：付款即可发货（后端 markAsShipped 同一口径）；
  // 普通鲜食仍要等急冻完成，不然会把还在生产的单发出去
  if (o.type === 'TASTING_PACK') return ['PAID', 'FREEZING'].includes(o.status)
  return o.status === 'FREEZING'
})

/**
 * 能不能改实际运费（2026-11-07）：发货那一刻填错了要能救。
 * 只有「已发货 / 已完成 / 售后中」且有这个数时才露出入口 ——
 * 口径和后端 updateActualShippingFee 保持一致。
 */
const canEditActualShippingFee = computed(() => {
  const o = order.value
  if (!o || typeof o.actualShippingFee !== 'number') return false
  return ['SHIPPED', 'COMPLETED', 'AFTERSALE'].includes(o.status)
})

const canEditAddress = computed(() => {
  if (!order.value) return false
  return !['SHIPPED', 'COMPLETED', 'CANCELLED'].includes(order.value.status)
})

const canEditPackagePlan = computed(() => {
  if (!order.value) return false
  return ['INIT', 'PENDING_PAYMENT', 'PAID'].includes(order.value.status)
})

const isOfflinePaidOrder = computed(() => {
  if (!order.value) return false
  const paid = order.value.paymentStatus === 'SUCCESS' || Boolean(order.value.paidAt)
  return paid && isOfflinePaymentMethod(order.value.paymentMethod)
})

const canAdjustAmount = computed(() => {
  if (!order.value || order.value.isSelfUse) return false
  const paid = order.value.paymentStatus === 'SUCCESS' || Boolean(order.value.paidAt)
  if (['SHIPPED', 'COMPLETED', 'CANCELLED'].includes(order.value.status)) return false
  if (isOfflinePaidOrder.value) return true
  return !paid && ['INIT', 'PENDING_PAYMENT'].includes(order.value.status)
})

const canAdminRefund = computed(() => {
  if (!order.value) return false
  const user = getStoredUser()
  const paid = order.value.paymentStatus === 'SUCCESS' || Boolean(order.value.paidAt)
  const refunded = order.value.refundStatus?.success === true
  return user?.role === 'ADMIN' && paid && order.value.paymentMethod === 'WECHAT_PAY' && !refunded
})

/* ===== 成品调整（2026-10-31）===== */
/** 员工能录入，只有管理员能标记已处理；钱不在这里动。 */
const isAdminUser = computed(() => getStoredUser()?.role === 'ADMIN')

/**
 * 登记线下退款（2026-11-19，设计 §4.2）：仅管理员、仅「线下收款 + 已付款」。
 *
 * 线上支付的退款走微信原路退回；线下收的钱在个人账户里，微信接口退不了，
 * 只能在这里手工登记，财务按登记日冲减收入。
 */
const canRegisterOfflineRefund = computed(
  () => isAdminUser.value && isOfflinePaidOrder.value && !order.value?.isSelfUse,
)

/** 已登记（未作废）退款合计；金额按分四舍五入，避免浮点尾巴 */
const offlineRefundTotal = computed(() =>
  sumOfflineRefundAmounts(offlineRefunds.value),
)

/** 还能退多少：实收 − 已登记，最小 0 */
const offlineRefundRemaining = computed(() =>
  resolveOfflineRefundRemaining(order.value?.amountTotal, offlineRefundTotal.value),
)

/** 退款日期上限：今天（上海时区）；下限是公共常量 FINANCE_START_DATE */
const offlineRefundMaxDate = computed(() => shanghaiTodayText())

/**
 * 管理员改预约制作日（2026-11-08）。
 * 员工端不露入口 —— 后台只放管理员改，员工点了只会报「没有权限」。
 * 采购一开始日期就锁死，入口直接消失，和后台判断保持一致。
 */
const canEditProductionDate = computed(
  () => isAdminUser.value && canAdminEditOrderProductionDate(order.value),
)

/** 日期选择器：管理员最早可以选今天（顾客自己改最早只能次日） */
const productionDatePickerState = computed(() =>
  resolveProductionDatePickerState({
    orderDate: order.value?.targetProductionDate ?? null,
    isAdmin: true,
  }),
)

const settlementShortageG = computed(() =>
  Math.max(0, Math.round(toNumber(financialSummary.value?.latestSettlement?.shortageG))),
)
const settlementSurplusG = computed(() => {
  const latest = financialSummary.value?.latestSettlement
  if (!latest) return 0
  if (typeof latest.surplusG === 'number') {
    return Math.max(0, Math.round(latest.surplusG))
  }
  return Math.max(
    0,
    Math.round(
      toNumber(latest.actualOutputG) -
        toNumber(latest.plannedOutputG) +
        toNumber(latest.shortageG),
    ),
  )
})
const settlementAdjustmentVisible = computed(() => {
  const summary = financialSummary.value
  if (!summary || !order.value || order.value.status === 'CANCELLED') return false
  if (Boolean(order.value.isSelfUse)) return false
  if (summary.settlementStatus !== 'SETTLED') return false
  return (
    settlementShortageG.value > 0 ||
    settlementSurplusG.value > 0 ||
    (summary.adjustments?.length || 0) > 0
  )
})
const settlementAdjustments = computed(
  () => financialSummary.value?.adjustments || [],
)
const settlementSuggestedRefundAmount = computed(() =>
  Math.abs(toNumber(financialSummary.value?.shortageAdjustmentAmount)),
)
function sumPendingAdjustments(onlyVisible: boolean): { refund: number; extra: number } {
  return settlementAdjustments.value
    .filter(
      (adjustment) =>
        adjustment.status === 'PENDING' &&
        (!onlyVisible || adjustment.visibleToCustomer),
    )
    .reduce(
      (total, adjustment) => {
        const amount = toNumber(adjustment.amount)
        if (amount < 0) total.refund += Math.abs(amount)
        if (amount > 0) total.extra += amount
        return total
      },
      { refund: 0, extra: 0 },
    )
}

function pendingAdjustmentText(onlyVisible: boolean): string {
  const pending = sumPendingAdjustments(onlyVisible)
  if (pending.refund > 0) return `待退 ¥${formatAmount(pending.refund)}`
  if (pending.extra > 0) return `待补 ¥${formatAmount(pending.extra)}`
  return ''
}

/** 顾客端真正会看到的待处理金额（仅顾客可见的记录） */
const settlementPendingText = computed(() => pendingAdjustmentText(true))
const settlementHint = computed(() => {
  if (!financialSummary.value) return ''
  if (settlementPendingText.value) {
    const delta =
      settlementShortageG.value > 0
        ? `缺口 ${settlementShortageG.value}g`
        : `余量 ${settlementSurplusG.value}g`
    return `顾客端显示：${settlementPendingText.value}（${delta}）`
  }
  const internalPending = pendingAdjustmentText(false)
  if (internalPending) {
    return `内部记录：${internalPending}（顾客不可见）`
  }
  if (settlementShortageG.value > 0) {
    return `缺口 ${settlementShortageG.value}g，建议退 ¥${formatAmount(
      settlementSuggestedRefundAmount.value,
    )}；提交后顾客端才会出现成品调整。`
  }
  if (settlementSurplusG.value > 0) {
    return `余量 ${settlementSurplusG.value}g，通常不补收；如要补收请手填金额。`
  }
  return '本次调整已处理，顾客端不再提示。'
})

/* ===== 2026-10-30 改版：状态 → 颜色 / 四段进度 / 主操作 ===== */

const isCancelled = computed(() => order.value?.status === 'CANCELLED')
const isAftersale = computed(() => order.value?.status === 'AFTERSALE')
const refundSucceeded = computed(() => order.value?.refundStatus?.success === true)

/** 线上原路退回的金额（同一张单后端只允许退一次线上款，所以就是这一笔） */
const onlineRefundAmount = computed(() =>
  refundSucceeded.value ? toNumber(order.value?.refundStatus?.amount) : 0,
)

/** 这单一共退回去多少：微信原路退 + 线下登记（未作废） */
const totalRefundedAmount = computed(
  () =>
    Math.round((onlineRefundAmount.value + offlineRefundTotal.value) * 100) / 100,
)

/** 退款后实收：顾客最终留下的钱 */
const netPaidAmount = computed(() => {
  const total = toNumber(order.value?.amountTotal ?? order.value?.totalAmount)
  return Math.max(0, Math.round((total - totalRefundedAmount.value) * 100) / 100)
})

/** 钱已经退满整单 —— 顶部大字、停单判断、费用区都用这一份 */
const fullyRefunded = computed(() => {
  const total = toNumber(order.value?.amountTotal ?? order.value?.totalAmount)
  return total > 0 && totalRefundedAmount.value + 0.005 >= total
})

/** 未发货 / 未完成 / 未取消前允许切换绑定狗狗（2026-12-15 恢复入口） */
const canSwitchDog = computed(() => {
  const status = order.value?.status
  return Boolean(status && !['SHIPPED', 'COMPLETED', 'CANCELLED'].includes(status))
})

/** 普通鲜食进入采购/生产/急冻后锁死红线（1A） */
const isLockedFreshFoodStage = computed(() => {
  const o = order.value
  if (!o) return false
  const isFreshFood = !o.type || o.type === 'FRESH_FOOD'
  return (
    isFreshFood &&
    ['PURCHASING', 'IN_PRODUCTION', 'FREEZING'].includes(o.status)
  )
})

/** 管理员取消订单预检与抽屉状态（2026-12-15） */
const cancelPreview = ref<AdminOrderCancelPreview | null>(null)
const cancelDrawerVisible = ref(false)
const cancellingOrder = ref(false)

const isOrderRefundProcessing = computed(() => {
  if (cancelPreview.value?.hasPendingRefund) return true
  const status = String(order.value?.refundStatus?.status || '').toUpperCase()
  return status === 'PENDING' || status === 'PROCESSING'
})

const reshippingTastingPack = ref(false)

async function handleReshipTastingPack() {
  if (!order.value || reshippingTastingPack.value) return
  uni.showModal({
    title: '免费补发试吃装',
    editable: true,
    placeholderText: '请填写补发原因（如：快递延误融化）',
    confirmText: '确认补发',
    cancelText: '取消',
    success: async (modalRes) => {
      if (!modalRes.confirm) return
      const reason = String(modalRes.content || '').trim()
      if (!reason) {
        uni.showToast({ title: '请填写补发原因', icon: 'none' })
        return
      }
      reshippingTastingPack.value = true
      try {
        const res = await request<any>({
          url: `/orders/${encodeURIComponent(order.value!.id)}/reship`,
          method: 'POST',
          data: { reason },
        })
        if (res.code === 0) {
          uni.showToast({
            title: `已建补发单 ${res.data?.orderNo || ''}`,
            icon: 'success',
          })
          await loadOrderDetail()
        } else {
          uni.showToast({ title: res.message || '补发失败', icon: 'none' })
        }
      } catch (err: any) {
        uni.showToast({ title: err?.message || '补发失败', icon: 'none' })
      } finally {
        reshippingTastingPack.value = false
      }
    },
  })
}

async function handleAftersaleReshipTastingPack() {
  if (!order.value || reshippingTastingPack.value) return
  uni.showModal({
    title: '免费补发试吃装',
    editable: true,
    placeholderText: '请填写补发原因（如：快递延误融化）',
    confirmText: '确认补发',
    cancelText: '取消',
    success: async (modalRes) => {
      if (!modalRes.confirm) return
      const reason = String(modalRes.content || '').trim()
      if (!reason) {
        uni.showToast({ title: '请填写补发原因', icon: 'none' })
        return
      }
      reshippingTastingPack.value = true
      try {
        const res = await request<any>({
          url: `/orders/${encodeURIComponent(order.value!.id)}/aftersale/resolve`,
          method: 'POST',
          data: { resolutionType: 'reshipped', adminNote: reason },
        })
        if (res.code === 0) {
          uni.showToast({
            title: `已建补发单 ${res.data?.reshipOrderNo || ''}`,
            icon: 'success',
          })
          await loadOrderDetail()
        } else {
          uni.showToast({ title: res.message || '补发失败', icon: 'none' })
        }
      } catch (err: any) {
        uni.showToast({ title: err?.message || '补发失败', icon: 'none' })
      } finally {
        reshippingTastingPack.value = false
      }
    },
  })
}

const canAdminCancelOrder = computed(() => {
  if (!isAdminUser.value || !order.value) return false
  if (isOrderRefundProcessing.value) return false
  if (cancelPreview.value) return cancelPreview.value.cancellable
  if (order.value.type === 'TASTING_PACK') {
    return [
      'PENDING_PAYMENT',
      'PAID',
      'PURCHASING',
      'IN_PRODUCTION',
      'FREEZING',
    ].includes(order.value.status)
  }
  return ['PENDING_PAYMENT', 'PAID'].includes(order.value.status)
})

const cancelButtonLabel = computed(() => {
  const scenario = cancelPreview.value?.scenario
  if (scenario === 'WECHAT_REFUND' || scenario === 'OFFLINE_REFUND') {
    return '取消订单（联动退款）'
  }
  return '取消订单'
})

const cancelLockNotice = computed(() => {
  if (!isAdminUser.value || !order.value) return ''
  if (cancelPreview.value?.lockReason) return cancelPreview.value.lockReason
  if (cancelPreview.value?.blockReason) return cancelPreview.value.blockReason
  if (isLockedFreshFoodStage.value) {
    return '已进入采购/生产流程，不可直接取消；如需退差价请使用退款功能，整单停单请走售后审批。'
  }
  if (['SHIPPED', 'COMPLETED'].includes(order.value.status)) {
    return '订单已发货或已完成，不可直接取消；如需退款请走售后或退款登记。'
  }
  return ''
})

const cancelOrderMeta = computed(() => ({
  orderNo: displayOrderNo.value || order.value?.orderNo || order.value?.id || '',
  typeLabel: order.value?.type === 'TASTING_PACK' ? '鲜食 · 试吃装' : '鲜食订单',
  customerName:
    order.value?.customer?.nickname ||
    order.value?.shippingAddressSnapshot?.recipientName ||
    '顾客',
  dogName: dogLine.value || '',
  statusLabel: heroStatusLabel.value || getStatusText(order.value?.status) || '',
}))

/**
 * 这次退款会不会退满整单（决定退款弹窗里要不要给「同时停单」）。
 * 2026-12-15 收口（1A）：仅对可取消的 PAID 状态与售后中（AFTERSALE）状态开放，
 * 采购/生产/急冻已锁死不给停单开关。
 * 2026-12-16 修复：补齐 AFTERSALE 状态（与后端 stopOrderAfterFullRefund 对齐），
 * 避免售后中在手机端全额退款后订单状态仍停留在「售后中」。
 */
const refundStopsOrderAvailable = computed(() => {
  const o = order.value
  if (!o) return false
  return canStaffRefundStopOrder({
    orderType: o.type,
    orderStatus: o.status,
    isLockedFreshFoodStage: isLockedFreshFoodStage.value,
    cancelPreviewCancellable: cancelPreview.value?.cancellable ?? null,
    totalRefundedAmount: totalRefundedAmount.value,
    refundDraftAmount: toNumber(refundAmountDraft.value),
    orderTotal: toNumber(o.amountTotal ?? o.totalAmount),
  })
})

/**
 * 正常流程一律品牌绿；**只有**售后（红）和已取消（灰）换色。
 * 以前七种颜色（橙黄蓝紫青…）员工记不住，而且绿色在订单列表里
 * 代表"鲜食"，到这页又代表"已支付"，同一个绿两个意思。
 */
const heroTone = computed(() => {
  if (isAftersale.value) return 'is-exception'
  if (isCancelled.value) return 'is-cancelled'
  return ''
})

/**
 * 顶部大字必须和「订单中心」列表用同一套说法。
 *
 * 之前这里用的是专业状态名：列表说「待发货」，详情说「急冻中」——
 * 同一张单两个叫法，员工对不上号（2026-10-30 自检发现）。
 * 2026-11-08 起列表把「处理中」拆成已付款 / 采购中 / 生产中，这里同步。
 */
const heroStatusLabel = computed(() => {
  const o = order.value
  if (!o) return ''
  /**
   * 退满整单才写「已退款」（2026-12-04）。
   * 以前只要有一笔退款成功就写「已退款」——退 ¥91 差价也这么写，
   * 员工会以为整单退了，不敢发货。
   */
  if (fullyRefunded.value) return '已退款'
  switch (o.status) {
    case 'INIT':
      return '待确认'
    case 'PENDING_PAYMENT':
      return '待付款'
    case 'PAID':
      return isTastingPack.value ? '待发货' : '已付款'
    case 'PURCHASING':
      return '采购中'
    case 'IN_PRODUCTION':
      return '生产中'
    case 'FREEZING':
      return '待发货'
    case 'SHIPPED':
      return '已发货'
    case 'COMPLETED':
      return '已完成'
    case 'CANCELLED':
      return '已取消'
    case 'AFTERSALE':
      return '售后中'
    default:
      return getStatusText(o.status)
  }
})

const heroSubline = computed(() => {
  const o = order.value
  if (!o) return ''
  switch (o.status) {
    case 'INIT':
      return '等待确认，还没进入付款'
    case 'PENDING_PAYMENT':
      return '顾客还没付钱'
    case 'PAID':
      // 这页不再有「开始制作」，文案不能再引着人去点
      return isTastingPack.value
        ? '现货在库，可以直接发货'
        : '钱已到账，等生产管理里开工'
    case 'PURCHASING':
      return '原料采购中'
    case 'IN_PRODUCTION':
      return '正在制作'
    case 'FREEZING':
      return '已经冻好，可以直接发货'
    case 'SHIPPED':
      return '已交快递'
    case 'COMPLETED':
      return o.isSelfUse ? '制作完工已自动完成（内部自用）' : '这单已经结束'
    case 'CANCELLED':
      return '这单已作废，不要照着做'
    case 'AFTERSALE':
      return o.aftersaleReason ? `顾客反馈：${o.aftersaleReason}` : '顾客提出了售后'
    default:
      return ''
  }
})

const heroTag = computed(() => {
  const o = order.value
  if (!o) return ''
  if (o.status === 'PENDING_PAYMENT' && o.paymentRemainingSeconds) {
    const minutes = Math.ceil(Number(o.paymentRemainingSeconds) / 60)
    return minutes > 0 ? `${minutes} 分钟内需付款` : '即将关闭'
  }
  if (isCancelled.value && o.cancelledAt) return `${formatShortDate(o.cancelledAt)} 取消`
  if (isAftersale.value && o.aftersaleSince) return `${formatShortDate(o.aftersaleSince)} 提出`
  return ''
})

/**
 * 四段进度：下单 → 支付 → 制作 → 发货。
 *
 * 十个状态收敛成四格，员工不用记"采购中/急冻中/制作中"的差别，
 * 只关心"走到第几格、下一步该谁动"。
 */
const progressSteps = computed(() => {
  const o = order.value
  if (!o) return []
  const paidDone =
    Boolean(o.paidAt) ||
    ['PAID', 'PURCHASING', 'IN_PRODUCTION', 'FREEZING', 'SHIPPED', 'COMPLETED'].includes(o.status)
  // 试吃装现货直发（PAID）无制作环节；缺货自动排产单（PURCHASING / IN_PRODUCTION）不能提前打勾
  const isTastingStockReady = isTastingPack.value && o.status === 'PAID'
  const madeDone =
    isTastingStockReady ||
    Boolean(o.shippedAt) ||
    ['FREEZING', 'SHIPPED', 'COMPLETED'].includes(o.status)
  const shippedDone = Boolean(o.shippedAt) || ['SHIPPED', 'COMPLETED'].includes(o.status)

  const rows = [
    { name: '下单', done: true, time: formatShortDate(o.createdAt) },
    {
      name: '支付',
      done: paidDone,
      time: paidDone ? (o.paidAt ? formatShortDate(o.paidAt) : '已完成') : '待付款',
    },
    {
      name: '制作',
      done: madeDone,
      time: isTastingPack.value
        ? o.status === 'PURCHASING'
          ? '备货采购中'
          : o.status === 'IN_PRODUCTION'
            ? '备货制作中'
            : o.status === 'PAID'
              ? '无需制作'
              : madeDone
                ? '已完成'
                : '—'
        : madeDone
          ? '已完成'
          : o.status === 'IN_PRODUCTION'
            ? '进行中'
            : paidDone
              ? '待开始'
              : '—',
    },
    {
      name: '发货',
      done: shippedDone,
      time: shippedDone
        ? formatShortDate(o.shippedAt)
        : o.status === 'FREEZING' || (isTastingPack.value && o.status === 'PAID')
          ? '待发货'
          : '—',
    },
  ]

  const firstOpen = rows.findIndex((row) => !row.done)
  return rows.map((row, index) => ({
    ...row,
    current: !isCancelled.value && firstOpen === index,
  }))
})

/** 主操作只跟"这一步该干的活"有关；没有就给一句提示，不放点不动的按钮 */
const primaryAction = computed<{ key: string; label: string; run: () => void } | null>(() => {
  if (canConfirmPayment.value) return { key: 'confirm', label: '确认收款', run: confirmPayment }
  /**
   * 这里**不给**「开始制作」：生产制作统一在「工作台 → 生产管理」里开工
   * （2026-10-30 老板定）。这页只负责收款、发货、退款。
   */
  if (canShip.value) return { key: 'ship', label: '填写运单并发货', run: shipOrder }
  /**
   * 退款只有当它是"这一步该做的事"时才做主按钮（售后中）。
   * 已发货 / 已完成 / 已取消的单，退款应该待在底部危险区，
   * 否则一进页面就是一个巨大的"退款"，像在催人退钱。
   */
  if (canAdminRefund.value && isAftersale.value) {
    return { key: 'refund', label: '退款 / 退差价', run: adminRefundOrder }
  }
  return null
})

/**
 * 管理员备注只在**开产前**有意义：开产后制作单已经带走备注，
 * 这页继续摆一个输入框，只会让人以为改了能同步过去。
 */
const remarkVisible = computed(() =>
  ['INIT', 'PENDING_PAYMENT', 'PAID', 'PURCHASING'].includes(order.value?.status || ''),
)


const addressLockHint = computed(() => {
  const status = order.value?.status
  if (status === 'CANCELLED') return '本单已取消，地址不能再改'
  if (status === 'COMPLETED') return '这单已结束，地址不能再改'
  return '已发货后不可修改'
})

const stageHint = computed(() => {
  const o = order.value
  if (!o) return ''
  if (isTastingPack.value && o.status === 'PAID') {
    return '试吃装是现货，直接点「发货」填运单就行，不用等生产。'
  }
  if (isTastingPack.value && o.status === 'PURCHASING') {
    return '试吃装缺货采购中：请到工作台「采购管理 → 今日待买」完成试吃装采购，完采后会自动生成厨房备货制作单。'
  }
  if (isTastingPack.value && o.status === 'IN_PRODUCTION') {
    return '试吃装备货制作中：厨房完工入库后，本单会自动流转至待发货。'
  }
  if (o.status === 'PAID' || o.status === 'PURCHASING') {
    return '原料齐了就等工作台「生产管理」里开工，这页不用点。'
  }
  if (o.status === 'IN_PRODUCTION') {
    return '制作进度在「生产任务」里推进，做完会自动进入「急冻中 / 待发货」。'
  }
  if (o.status === 'SHIPPED') return '已经交给快递，后续物流以快递为准。'
  if (o.status === 'COMPLETED') return '这单已经结束，不需要再操作。'
  return ''
})

const aftersaleTypeLabel = computed(() => {
  const type = order.value?.aftersaleType
  if (!type) return '未填写'
  const map: Record<string, string> = {
    REFUND: '退款',
    RESHIP: '免费补发',
    REMAKE: '重做',
    COMPLAINT: '投诉',
    RESOLVED: '已协商解决',
  }
  return map[type] || type
})

const refundRecordSummary = computed(() => (refundSucceeded.value ? '已原路退回' : ''))

// ========== 员工端多食谱局部售后处理 ==========
const staffAftersaleModalVisible = ref(false)
const submittingStaffAftersale = ref(false)
const staffAftersaleForm = ref<{
  resolutionType: 'remade' | 'refunded' | 'resolved'
  orderItemIds: string[]
  targetProductionDate: string
  refundAmountText: string
  adminNote: string
}>({
  resolutionType: 'remade',
  orderItemIds: [],
  targetProductionDate: '',
  refundAmountText: '',
  adminNote: '',
})

function isStaffAftersaleItem(itemId?: string) {
  if (!itemId) return false
  return Boolean(order.value?.aftersaleOrderItemIds?.includes(itemId))
}

function isStaffItemRemade(itemId?: string) {
  if (!itemId) return false
  const remakes = order.value?.remakeOrders || []
  return remakes.some((r) => {
    if (!Array.isArray(r.remakeSourceOrderItemIds) || r.remakeSourceOrderItemIds.length === 0) {
      return true
    }
    return r.remakeSourceOrderItemIds.includes(itemId)
  })
}

const staffRemainingRefundable = computed(() => {
  if (!order.value) return 0
  if (order.value.refundSummary) {
    return Math.max(0, Number(order.value.refundSummary.remainingRefundable || 0))
  }
  return Math.max(0, Number(order.value.amountTotal ?? order.value.totalAmount ?? 0))
})

const aftersaleScopeLabel = computed(() => {
  const o = order.value
  if (!o || !orderItems.value.length) return ''
  const selectedIds = o.aftersaleOrderItemIds || []
  if (!selectedIds.length || selectedIds.length >= orderItems.value.length) {
    return orderItems.value.length > 1 ? `整单（共 ${orderItems.value.length} 道食谱）` : ''
  }
  const names = orderItems.value
    .filter((it) => it.id && selectedIds.includes(it.id))
    .map((it) => it.recipeSnapshot?.name || '食谱')
  return `局部售后（${names.length}/${orderItems.value.length} 道：${names.join('、')}）`
})

const staffAftersaleModalTitle = computed(() => {
  if (staffAftersaleForm.value.resolutionType === 'remade') return '安排免费重做（支持局部）'
  if (staffAftersaleForm.value.resolutionType === 'refunded') return '审核通过并原路退款'
  return '驳回申请 / 售后结案'
})

function calcStaffSelectedRefundSum(itemIds: string[]) {
  const picked = new Set(itemIds)
  const sum = orderItems.value
    .filter((it) => it.id && picked.has(it.id))
    .reduce((acc, it: any) => acc + Number(it.itemDisplayTotal ?? 0), 0)
  return Math.min(staffRemainingRefundable.value, Math.round(sum * 100) / 100)
}

function openStaffAftersaleModal(resolutionType: 'remade' | 'refunded' | 'resolved') {
  if (!order.value) return
  const defaultIds =
    order.value.aftersaleOrderItemIds && order.value.aftersaleOrderItemIds.length > 0
      ? [...order.value.aftersaleOrderItemIds]
      : orderItems.value.map((it) => String(it.id || '')).filter(Boolean)
  const activeIds =
    resolutionType === 'remade'
      ? defaultIds.filter((id) => !isStaffItemRemade(id))
      : defaultIds
  const tomorrow = new Date()
  tomorrow.setDate(tomorrow.getDate() + 1)
  const y = tomorrow.getFullYear()
  const m = String(tomorrow.getMonth() + 1).padStart(2, '0')
  const d = String(tomorrow.getDate()).padStart(2, '0')
  const suggestedRefund =
    activeIds.length > 0 && activeIds.length < orderItems.value.length
      ? calcStaffSelectedRefundSum(activeIds)
      : staffRemainingRefundable.value

  staffAftersaleForm.value = {
    resolutionType,
    orderItemIds: activeIds,
    targetProductionDate: `${y}-${m}-${d}`,
    refundAmountText: suggestedRefund > 0 ? suggestedRefund.toFixed(2) : '',
    adminNote: '',
  }
  staffAftersaleModalVisible.value = true
}

function closeStaffAftersaleModal() {
  staffAftersaleModalVisible.value = false
}

function toggleStaffAftersaleItem(item: any) {
  const id = String(item?.id || '')
  if (!id) return
  if (
    isStaffItemRemade(id) ||
    Boolean((order.value as any)?.refundedOrderItemIds?.includes(id))
  ) {
    return
  }
  const list = staffAftersaleForm.value.orderItemIds
  if (list.includes(id)) {
    staffAftersaleForm.value.orderItemIds = list.filter((x) => x !== id)
  } else {
    staffAftersaleForm.value.orderItemIds = [...list, id]
  }
  if (staffAftersaleForm.value.resolutionType === 'refunded') {
    if (staffAftersaleForm.value.orderItemIds.length === 0) {
      staffAftersaleForm.value.refundAmountText = ''
      return
    }
    const amt =
      staffAftersaleForm.value.orderItemIds.length < orderItems.value.length
        ? calcStaffSelectedRefundSum(staffAftersaleForm.value.orderItemIds)
        : staffRemainingRefundable.value
    staffAftersaleForm.value.refundAmountText = amt > 0 ? amt.toFixed(2) : ''
  }
}

function onStaffRemakeDateChange(e: any) {
  staffAftersaleForm.value.targetProductionDate = String(e?.detail?.value || '')
}

async function submitStaffAftersaleResolve() {
  if (!order.value || submittingStaffAftersale.value) return
  const form = staffAftersaleForm.value
  if (
    form.resolutionType !== 'resolved' &&
    orderItems.value.length > 1 &&
    form.orderItemIds.length === 0
  ) {
    uni.showToast({ title: '请至少勾选 1 道食谱', icon: 'none' })
    return
  }

  let refundAmount: number | undefined
  if (form.resolutionType === 'refunded') {
    const parsed = Number(form.refundAmountText)
    if (!Number.isFinite(parsed) || parsed <= 0) {
      uni.showToast({ title: '请输入有效的退款金额', icon: 'none' })
      return
    }
    if (parsed > staffRemainingRefundable.value + 0.005) {
      uni.showToast({
        title: `最多可退 ¥${staffRemainingRefundable.value.toFixed(2)}`,
        icon: 'none',
      })
      return
    }
    refundAmount = Math.round(parsed * 100) / 100
    const confirmed = await new Promise<boolean>((resolve) => {
      uni.showModal({
        title: '确认原路退款',
        content: `确认向顾客原路退回 ¥${refundAmount!.toFixed(2)}？该操作不可撤销。`,
        confirmText: '确认退款',
        success: (res) => resolve(Boolean(res.confirm)),
        fail: () => resolve(false),
      })
    })
    if (!confirmed) return
  }

  submittingStaffAftersale.value = true
  try {
    const res = await request({
      url: `/orders/${encodeURIComponent(order.value.id)}/aftersale/resolve`,
      method: 'POST',
      data: {
        resolutionType: form.resolutionType,
        adminNote: form.adminNote.trim() || undefined,
        ...(form.resolutionType === 'remade' && form.targetProductionDate
          ? { targetProductionDate: form.targetProductionDate }
          : {}),
        ...(form.resolutionType !== 'resolved' && form.orderItemIds.length > 0
          ? { orderItemIds: form.orderItemIds }
          : {}),
        ...(form.resolutionType === 'refunded' && refundAmount !== undefined
          ? { refundAmount }
          : {}),
      },
    })
    if (res.code !== 0) {
      throw new Error(res.message || '售后处理失败')
    }
    staffAftersaleModalVisible.value = false
    const remakeNo = res.data?.remakeOrderNo
    uni.showToast({
      title:
        form.resolutionType === 'remade' && remakeNo
          ? `已生成重做单 ${remakeNo}`
          : form.resolutionType === 'refunded'
            ? '退款已发起'
            : '售后已结案',
      icon: 'none',
    })
    await loadOrderDetail()
  } catch (err: any) {
    uni.showToast({ title: err?.message || '处理失败', icon: 'none' })
  } finally {
    submittingStaffAftersale.value = false
  }
}

const shippingInfoVisible = computed(() =>
  Boolean(order.value?.trackingNumber || order.value?.carrierCode),
)

const carrierLabel = computed(() => {
  const code = order.value?.carrierCode
  if (!code) return '快递'
  const hit = (carriers as Array<{ code: string; name: string }>).find((item) => item.code === code)
  return hit?.name || code
})

const estimatedShippingText = computed(() =>
  order.value?.estimatedShippingDate ? formatShortDate(order.value.estimatedShippingDate) : '',
)

const dogLine = computed(() => {
  const dog: any = firstOrderItem.value?.dog
  if (!dog) return '未绑定狗狗'
  const parts = [dog.name]
  if (dog.breedName) parts.push(dog.breedName)
  if (dog.weightKg) parts.push(`${dog.weightKg}kg`)
  return `给 ${parts.filter(Boolean).join(' · ')}`
})

/**
 * 发货弹窗顶部的那一行「狗狗」：一单可能有多个明细、绑了不同的狗，
 * 寄件时要一次看清寄给谁家的哪几只。
 */
const shipDogSummary = computed(() => buildShipDogSummary(orderItems.value))

/**
 * 费用明细要算得平：商品 + 运费 = 实收。
 * 以前"商品费用"和"总计"用的是同一个数，看着就像算错钱。
 */
const productAmount = computed(() => {
  const o = order.value
  if (!o) return 0
  if (typeof o.amountProduct === 'number') return o.amountProduct
  const total = Number(o.totalAmount ?? o.amountTotal ?? 0)
  const shipping = Number(o.amountShipping ?? 0)
  return Math.max(0, total - shipping)
})

const paymentMethodLabel = computed(() => {
  const o = order.value
  if (!o) return ''
  const base = getPaymentMethod(o.paymentMethod)
  return refundSucceeded.value ? `${base} · 已退款` : base
})

const orderItems = computed<OrderItemDetail[]>(() => {
  if (!order.value) return []
  if (Array.isArray(order.value.items) && order.value.items.length > 0) {
    return order.value.items
  }
  return order.value.firstItem ? [order.value.firstItem] : []
})

const firstOrderItem = computed(() => orderItems.value[0] || null)

/**
 * 顾客在确认订单页填的备注（存在每条明细的 customRequirements）。
 * 多条明细可能重复同一条，去重后再合并展示。
 */
const customerNoteText = computed(() => {
  const notes = orderItems.value
    .map((item) => (item.customRequirements || '').trim())
    .filter((note, index, all) => Boolean(note) && all.indexOf(note) === index)
  return notes.join('；')
})

const orderCustomerName = computed(() => {
  return order.value?.customerName || order.value?.customer?.nickname || order.value?.address?.recipientName || ''
})

const orderCustomerPhone = computed(() => {
  return order.value?.customerPhone || order.value?.customer?.phone || (order.value?.address ? getOrderAddressPhone(order.value.address) : '')
})

const currentDogId = computed(() => firstOrderItem.value?.dog?.id || firstOrderItem.value?.dogId || order.value?.dogId || '')

const hasProductionPhotos = computed(() => {
  return Boolean(order.value?.productionPhotos?.photos?.length)
})

const dogMatchedAddresses = computed(() => {
  return customerAddresses.value.filter((address) => address.usedByCurrentDog)
})

const otherCustomerAddresses = computed(() => {
  return customerAddresses.value.filter((address) => !address.usedByCurrentDog)
})

const totalQuantityG = computed(() => {
  return orderItems.value.reduce((sum, item) => sum + toNumber(item.quantityG), 0)
})

const totalPackageCount = computed(() => {
  return orderItems.value.reduce((sum, item) => {
    const planTotal = Array.isArray(item.packagePlan)
      ? item.packagePlan.reduce((planSum, row) => planSum + toNumber(row.packageCount), 0)
      : 0
    return sum + (planTotal || toNumber(item.packageCount))
  }, 0)
})

const rawIngredientDetails = computed(() => {
  return order.value?.pricingBreakdownSnapshot?.ingredientDetails || []
})

const ingredientUsageRows = computed(() => {
  return rawIngredientDetails.value.map((detail, index) => {
    const amount = getIngredientUsageAmount(detail)
    const unit = detail.unit || 'g'
    return {
      key: `${detail.ingredientId || detail.name || 'ingredient'}-${index}`,
      name: detail.procurementSkuName || detail.name || '未命名原料',
      type: detail.type || '',
      typeLabel: formatIngredientType(detail.type),
      amount,
      amountLabel: `${formatNumber(amount)}${unit}`,
    }
  })
})

const packageDraftTotalG = computed(() => {
  return packageRows.value.reduce((sum, row) => {
    return sum + readPositiveInteger(row.packageSpecG) * readPositiveInteger(row.packageCount)
  }, 0)
})
const normalizedRemarkDraft = computed(() => remarkDraft.value.trim())
const currentAdminRemark = computed(() => (order.value?.adminRemark ?? '').trim())
const isAdminRemarkDirty = computed(() => normalizedRemarkDraft.value !== currentAdminRemark.value)
const canClearAdminRemark = computed(() => Boolean(normalizedRemarkDraft.value || currentAdminRemark.value))

function getStoredUser() {
  try {
    return uni.getStorageSync('userInfo') || uni.getStorageSync('user') || null
  } catch (error) {
    return null
  }
}

const addressRegionText = computed(() => {
  return [addressForm.value.province, addressForm.value.city, addressForm.value.district].filter(Boolean).join(' ')
})

// 加载订单详情
async function loadOrderDetail() {
  if (!orderId.value) return

  loading.value = true
  uni.showLoading({ title: '加载中...' })

  try {
    const response = await request({
      url: `/admin/orders/${orderId.value}`,
      method: 'GET',
    })

    if (response.code === 0 && response.data) {
      order.value = response.data
      remarkDraft.value = response.data.adminRemark || ''
      void ensureProductionPhotoShareToken()
      void loadOrderFinancialSummary()
      void loadShipment()
      if (canRegisterOfflineRefund.value) await loadOfflineRefunds()
      if (isAdminUser.value) void loadCancelPreview()
    }
  } catch (error: any) {
    console.error('[OrderDetail] Load error:', error)
    uni.showToast({
      title: '加载失败',
      icon: 'none',
    })
  } finally {
    loading.value = false
    uni.hideLoading()
  }
}

/**
 * 读取生产结算摘要（管理员/员工都能读）。
 * 没有结算、接口失败都静默当成"还没有成品调整"，不影响主页面。
 */
async function loadOrderFinancialSummary() {
  if (!orderId.value) return
  loadingFinancialSummary.value = true
  try {
    const response = await getAdminOrderFinancialSummary(orderId.value)
    financialSummary.value =
      response.code === 0 && response.data ? response.data : null
  } catch (error) {
    console.error('[OrderDetail] Financial summary error:', error)
    financialSummary.value = null
  } finally {
    loadingFinancialSummary.value = false
  }
}

/**
 * 读订单的线下退款登记（仅管理员 + 线下已付款单会展示的卡片用到）。
 * 失败按"还没有登记"处理，不影响订单主体信息。
 */
async function loadOfflineRefunds() {
  if (!orderId.value) return
  loadingOfflineRefunds.value = true
  try {
    const response = await listOrderOfflineRefunds(orderId.value)
    offlineRefunds.value =
      response.code === 0 && Array.isArray(response.data) ? response.data : []
  } catch (error) {
    console.error('[OrderDetail] Offline refunds error:', error)
    offlineRefunds.value = []
  } finally {
    loadingOfflineRefunds.value = false
  }
}

async function loadCancelPreview() {
  if (!orderId.value || !isAdminUser.value) return
  try {
    const res = await getAdminOrderCancelPreview(orderId.value)
    cancelPreview.value = res.code === 0 && res.data ? res.data : null
  } catch {
    cancelPreview.value = null
  }
}

async function openAdminCancelDrawer() {
  if (!orderId.value || !isAdminUser.value) return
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

async function submitAdminCancelOrder(payload: AdminCancelOrderPayload) {
  if (!orderId.value || cancellingOrder.value) return
  cancellingOrder.value = true
  try {
    const res = await adminCancelOrder(orderId.value, payload)
    if (res.code === 0 && res.data) {
      cancelDrawerVisible.value = false
      uni.showToast({
        title:
          res.data.outcome === 'REFUND_PROCESSING'
            ? '已提交微信退款，到账后订单将自动取消'
            : res.data.message || '订单已取消',
        icon: 'none',
        duration: 2800,
      })
      await loadOrderDetail()
    } else {
      uni.showToast({ title: res.message || '取消失败', icon: 'none' })
    }
  } catch (error: any) {
    uni.showToast({ title: error?.message || '取消失败', icon: 'none' })
  } finally {
    cancellingOrder.value = false
  }
}

async function openOfflineRefundPanel() {
  // 先把最新的「已登记合计」拉回来，再算默认金额：不能用上一屏的旧数，
  // 否则刚退完一笔再打开，默认金额会多出已经退掉的那部分
  await loadOfflineRefunds()
  offlineRefundAmount.value = resolveOfflineRefundDefaultAmount(
    order.value?.amountTotal,
    offlineRefundTotal.value,
  )
  offlineRefundDate.value = shanghaiTodayText()
  offlineRefundMethod.value = 'WECHAT'
  offlineRefundAccount.value = getLastAccount()
  offlineRefundNote.value = ''
  offlineRefundVisible.value = true
}

function closeOfflineRefundPanel() {
  if (savingOfflineRefund.value) return
  offlineRefundVisible.value = false
}

function onOfflineRefundDateChange(event: any) {
  const value = String(event?.detail?.value || '')
  // picker 已经按 start/end 裁剪，这里再兜一层：选中越界日期就当没选
  if (!validateOfflineRefundDate(value, offlineRefundMaxDate.value).ok) return
  offlineRefundDate.value = value
}

function offlineRefundMethodLabel(method?: string): string {
  const matched = OFFLINE_REFUND_METHOD_OPTIONS.find(
    (option) => option.value === method,
  )
  return matched?.label || method || '其他'
}

async function submitOfflineRefund() {
  if (savingOfflineRefund.value) return

  const amountCheck = validateOfflineRefundAmount(
    offlineRefundAmount.value,
    offlineRefundRemaining.value,
  )
  if (!amountCheck.ok) {
    uni.showToast({ title: amountCheck.message, icon: 'none' })
    return
  }
  if (
    isLockedFreshFoodStage.value &&
    amountCheck.amount + 0.005 >= offlineRefundRemaining.value
  ) {
    uni.showToast({
      title: '进入采购后仅支持退差价（部分退款）；整单停单请走售后审批',
      icon: 'none',
      duration: 2800,
    })
    return
  }
  const dateCheck = validateOfflineRefundDate(
    offlineRefundDate.value,
    offlineRefundMaxDate.value,
  )
  if (!dateCheck.ok) {
    uni.showToast({ title: dateCheck.message, icon: 'none' })
    return
  }
  const amount = amountCheck.amount

  savingOfflineRefund.value = true
  try {
    await registerOrderOfflineRefund(orderId.value, {
      amount,
      refundedAt: offlineRefundDate.value,
      method: offlineRefundMethod.value,
      payerAccount: offlineRefundAccount.value,
      note: offlineRefundNote.value.trim() || undefined,
    })
    offlineRefundVisible.value = false
    // 登记会改变「已登记合计 / 剩余」，刷新整页和列表后再提示
    await loadOrderDetail()
    uni.showToast({ title: '已登记', icon: 'success' })
  } catch (error: any) {
    // 后端校验文案（如「累计退款 X 元超过该单实收 Y 元」）较长，
    // 用弹窗原样展示，避免 toast 被截断后看不出到底超了多少
    uni.showModal({
      title: '登记失败',
      content: error?.message || '请稍后重试',
      showCancel: false,
    })
  } finally {
    savingOfflineRefund.value = false
  }
}

// 格式化函数
function formatAmount(amount?: number): string {
  const value = toNumber(amount)
  return value.toFixed(2)
}

function toNumber(value: unknown): number {
  const numberValue = typeof value === 'string' ? Number(value) : Number(value || 0)
  return Number.isFinite(numberValue) ? numberValue : 0
}

function readPositiveInteger(value: unknown): number {
  const parsed = Math.floor(toNumber(value))
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0
}

function shortOrderId(orderId: string): string {
  return orderId ? orderId.slice(-8).toUpperCase() : '-'
}

/**
 * 弹窗里展示订单号也统一成新格式（2026-10-30）。
 * 老订单没有 orderNo 时退回短 id —— 聊胜于无，但至少新单不会显示 uuid。
 */
function orderNoText(currentOrder: OrderDetail): string {
  return currentOrder.orderNo || shortOrderId(currentOrder.id)
}

function getOrderConfirmContent(currentOrder: OrderDetail): string {
  return [
    '确认收到该订单款项？',
    `订单：${orderNoText(currentOrder)}`,
    `客户：${getOrderCustomerText(currentOrder)}`,
    `商品：${getOrderProductText(currentOrder)}`,
    `金额：¥${formatAmount(currentOrder.totalAmount || currentOrder.amountTotal)}`,
  ].join('\n')
}

function getOrderCustomerText(currentOrder: OrderDetail): string {
  const name = currentOrder.customerName || currentOrder.customer?.nickname || currentOrder.address?.recipientName || '未记录客户'
  const phone = currentOrder.customerPhone || currentOrder.customer?.phone || currentOrder.address?.phone || currentOrder.address?.recipientPhone || ''
  return phone ? `${name} ${formatPhoneForStaffOrder(phone)}` : name
}

function getOrderProductText(currentOrder: OrderDetail): string {
  const item = currentOrder.items?.[0] || currentOrder.firstItem
  const recipeName = item?.recipeSnapshot?.name || '未记录商品'
  const dogName = item?.dog?.name ? `（${item.dog.name}）` : ''
  const spec = item ? ` ${formatPackagePlan(item)}` : ''
  return `${recipeName}${dogName}${spec}`
}

function formatDateTime(dateStr?: string): string {
  if (!dateStr) return '--'
  return formatShortDateTime(dateStr)
}

function formatPhoneForStaffOrder(phone?: string): string {
  return phone || '--'
}

function formatGrams(value?: number): string {
  return `${formatNumber(toNumber(value))}g`
}

function formatNumber(value: number): string {
  const rounded = Math.round(value * 10) / 10
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1)
}

function formatPackagePlan(item: OrderItemDetail): string {
  if (Array.isArray(item.packagePlan) && item.packagePlan.length > 0) {
    return item.packagePlan
      .map((row) => `${formatNumber(toNumber(row.packageSpecG))}g×${toNumber(row.packageCount)}袋`)
      .join('，')
  }
  return `${formatNumber(toNumber(item.packageSpecG))}g×${toNumber(item.packageCount)}袋`
}

function formatPreparation(item: OrderItemDetail): string {
  return [
    item.cookingMethod ? `熟制: ${formatMethod(item.cookingMethod)}` : '',
    item.vacuumBagSpec ? `真空袋: ${item.vacuumBagSpec}` : '',
  ]
    .filter(Boolean)
    .join(' · ')
}

function formatMethod(method: string): string {
  const map: Record<string, string> = {
    RAW: '生制',
    COOKED: '熟制',
    STEAMED: '蒸制',
    BOILED: '水煮',
    MIXED: '混合',
  }
  return map[method] || method
}

function getIngredientUsageAmount(detail: IngredientUsageDetail): number {
  return toNumber(detail.purchaseAmount ?? detail.netAmount ?? detail.amount)
}

function formatIngredientType(type?: string): string {
  const map: Record<string, string> = {
    FOOD: '食材',
    SUPPLEMENT: '补剂',
    PACKAGING: '包装',
  }
  return type ? map[type] || type : '原料'
}

function formatUsageTotalByType(type: 'FOOD' | 'SUPPLEMENT'): string {
  const rows = rawIngredientDetails.value.filter((detail) => detail.type === type)
  if (rows.length === 0) return '未记录'
  const gramTotal = rows
    .filter((detail) => !detail.unit || detail.unit === 'g')
    .reduce((sum, detail) => sum + getIngredientUsageAmount(detail), 0)
  const nonGramRows = rows.filter((detail) => detail.unit && detail.unit !== 'g')
  const parts = []
  if (gramTotal > 0) parts.push(formatGrams(gramTotal))
  if (nonGramRows.length > 0) parts.push(`${nonGramRows.length}种非克重`)
  return parts.join(' + ') || `${rows.length}种`
}

function formatRegionText(region?: { province?: string; city?: string; district?: string }): string {
  if (!region) return ''
  return [region.province, region.city, region.district].filter(Boolean).join(' ')
}

function getOrderAddressPhone(address: NonNullable<OrderDetail['address']>): string {
  return address.phone || address.recipientPhone || ''
}

function getOrderAddressRegionText(address: NonNullable<OrderDetail['address']>): string {
  const raw = address.regionText || formatRegionText(address.region)
  // 直辖市（上海市 上海市 浦东新区）会把省和市显示两遍，相邻重复段去掉
  const parts = String(raw || '').split(/\s+/).filter(Boolean)
  return parts.filter((part, index) => index === 0 || part !== parts[index - 1]).join(' ')
}

function getOrderAddressDetail(address: NonNullable<OrderDetail['address']>): string {
  return address.detailAddress || address.detail || ''
}

function getStatusText(orderOrStatus: OrderDetail | string): string {
  const status = typeof orderOrStatus === 'string' ? orderOrStatus : orderOrStatus.status
  if (typeof orderOrStatus !== 'string' && isRefundedOrder(orderOrStatus)) {
    return '已退款（钱款原路退回）'
  }
  const statusMap: Record<string, string> = {
    INIT: '待确认',
    PENDING_PAYMENT: '待付款',
    PAID: '已付款',
    PURCHASING: '采购中',
    IN_PRODUCTION: '生产中',
    FREEZING: '待发货',
    SHIPPED: '已发货',
    COMPLETED: '已完成',
    CANCELLED: '已取消',
    AFTERSALE: '售后中',
  }
  return statusMap[status] || status
}

function isRefundedOrder(currentOrder: OrderDetail): boolean {
  return currentOrder.status === 'CANCELLED' && currentOrder.refundStatus?.success === true
}

function getPaymentMethod(method?: string): string {
  const methodMap: Record<string, string> = {
    // 真实枚举（后端存的）：WECHAT_PAY / ADMIN / OFFLINE / OFFLINE_* / OTHER
    WECHAT_PAY: '微信支付',
    ADMIN: '线下收款（后台确认）',
    OFFLINE: '线下收款',
    OFFLINE_WECHAT: '线下收款（微信）',
    OFFLINE_ALIPAY: '线下收款（支付宝）',
    OTHER: '线下收款（其他）',
    SELF_USE: '内部自用',
    // 历史数据/其它渠道
    WECHAT: '微信支付',
    ALIPAY: '支付宝',
  }
  return method ? methodMap[method] || method : '未支付'
}

// 操作
function formatShortDate(value?: string | null): string {
  if (!value) return '—'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return String(value)
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${month}-${day}`
}

/**
 * 管理员选了新日期（2026-11-08）。
 * 先让管理员看清「从哪天改到哪天」再保存 —— 点开选择器直接确定就把订单推迟，
 * 排产和采购都会跟着变，不能点错。
 */
function onProductionDateSelected(event: any) {
  const newDateStr = String(event?.detail?.value || '')
  if (!order.value) return

  const currentDateStr = order.value.targetProductionDate
    ? formatShanghaiDateOnly(order.value.targetProductionDate)
    : ''

  const check = checkProductionDateSelection({
    selectedDate: newDateStr,
    minDate: productionDatePickerState.value.minDate,
    currentDate: currentDateStr,
  })

  if (check === 'before-min') {
    uni.showToast({ title: '最早只能选今天', icon: 'none' })
    return
  }
  if (check === 'unchanged') {
    uni.showToast({ title: '制作日期没有变化', icon: 'none' })
    return
  }

  const content = currentDateStr
    ? `预约制作日将从 ${formatProductionDateLabel(order.value.targetProductionDate)} 改到 ${formatProductionDateLabel(newDateStr)}，确认吗？`
    : `预约制作日将设为 ${formatProductionDateLabel(newDateStr)}，确认吗？`

  uni.showModal({
    title: '确认改期',
    content,
    success: (result) => {
      if (result.confirm) {
        void updateProductionDate(newDateStr)
      }
    },
  })
}

async function updateProductionDate(newDateStr: string) {
  if (!order.value) return

  uni.showLoading({ title: '保存中...' })
  try {
    const response = await updateOrderProductionDate(order.value.id, newDateStr)
    if (response.code !== 0) {
      throw new Error(response.message || '改期失败')
    }

    uni.hideLoading()
    // 先刷新整页再提示：loadOrderDetail 会弹「加载中」，会把成功提示顶掉
    await loadOrderDetail()
    uni.showToast({ title: '改期成功', icon: 'success' })
  } catch (error: any) {
    uni.hideLoading()
    console.error('[OrderDetail] Update production date error:', error)

    // 后台报错一半是英文（状态刚翻、权限），统一翻成人话再弹
    const copy = describeProductionDateUpdateError(error?.message)
    if (copy.shouldRefresh) {
      // 采购已经开始 —— 刷一次，让「改期」入口按真实状态消失
      await loadOrderDetail()
    }
    uni.showToast({ title: copy.text, icon: 'none' })
  }
}

function copyTrackingNumber() {
  const no = order.value?.trackingNumber
  if (!no) return
  uni.setClipboardData({
    data: no,
    success: () => {
      uni.showToast({ title: '单号已复制', icon: 'success' })
    },
  })
}

function copyPhone() {
  if (!orderCustomerPhone.value) return
  uni.setClipboardData({
    data: orderCustomerPhone.value,
    success: () => {
      uni.showToast({
        title: '已复制',
        icon: 'success',
      })
    },
  })
}

function copyOrderId() {
  const value = displayOrderNo.value
  if (!value) return
  uni.setClipboardData({
    data: value,
    success: () => {
      uni.showToast({
        title: '订单号已复制',
        icon: 'success',
      })
    },
  })
}

function copyFullAddress() {
  if (!order.value?.address) return
  const address = order.value.address
  const content = [
    address.recipientName,
    getOrderAddressPhone(address),
    getOrderAddressRegionText(address),
    getOrderAddressDetail(address),
  ]
    .filter(Boolean)
    .join(' ')
  uni.setClipboardData({
    data: content,
    success: () => {
      uni.showToast({
        title: '地址已复制',
        icon: 'success',
      })
    },
  })
}

function getFirstProductionPhotoUrl(): string {
  return order.value?.productionPhotos?.photos?.[0] || ''
}

function getProductionPhotosShareDogName(): string {
  const names = new Set<string>()
  orderItems.value.forEach((item) => {
    const dogName = (item.dog?.name || '').trim()
    if (dogName) {
      names.add(dogName)
    }
  })
  const dogNames = Array.from(names)
  if (dogNames.length === 0) return 'Setar赛文的食堂'
  if (dogNames.length === 1) return dogNames[0]
  return `${dogNames[0]}等${dogNames.length}只狗狗`
}

function getProductionPhotosShareTitle(): string {
  return `${getProductionPhotosShareDogName()}备餐图`
}

function getProductionPhotosShareImageUrl(): string {
  return sharePhotoImageUrl.value || normalizeImageUrl(getFirstProductionPhotoUrl())
}

async function prepareProductionPhotoShareImage() {
  const firstPhoto = normalizeImageUrl(getFirstProductionPhotoUrl())
  if (!firstPhoto) {
    sharePhotoImageUrl.value = ''
    sharePhotoSourceUrl.value = ''
    isPreparingSharePhotoImage.value = false
    return
  }
  if (sharePhotoSourceUrl.value === firstPhoto && (sharePhotoImageUrl.value || isPreparingSharePhotoImage.value)) {
    return
  }

  sharePhotoSourceUrl.value = firstPhoto
  sharePhotoImageUrl.value = ''
  if (!/^https?:\/\//.test(firstPhoto)) {
    sharePhotoImageUrl.value = firstPhoto
    return
  }

  isPreparingSharePhotoImage.value = true
  try {
    const downloadRes = await uni.downloadFile({ url: firstPhoto })
    if (sharePhotoSourceUrl.value !== firstPhoto) return
    const statusCode = Number(downloadRes.statusCode || 0)
    sharePhotoImageUrl.value =
      statusCode >= 200 && statusCode < 300 && downloadRes.tempFilePath ? downloadRes.tempFilePath : firstPhoto
  } catch (error) {
    if (sharePhotoSourceUrl.value === firstPhoto) {
      sharePhotoImageUrl.value = firstPhoto
    }
  } finally {
    if (sharePhotoSourceUrl.value === firstPhoto) {
      isPreparingSharePhotoImage.value = false
    }
  }
}

async function ensureProductionPhotoShareToken() {
  if (!order.value) return
  if (!hasProductionPhotos.value) {
    shareToken.value = ''
    shareTokenOrderId.value = ''
    sharePhotoImageUrl.value = ''
    sharePhotoSourceUrl.value = ''
    return
  }
  void prepareProductionPhotoShareImage()
  if (shareToken.value && shareTokenOrderId.value === order.value.id) {
    return
  }

  try {
    const response = await request({
      url: `/orders/${order.value.id}/share-photos`,
      method: 'POST',
      quiet: true,
      suppressErrorToast: true,
    })
    if (response.code === 0 && response.data?.token) {
      shareToken.value = response.data.token
      shareTokenOrderId.value = order.value.id
    } else {
      shareToken.value = ''
      shareTokenOrderId.value = ''
    }
  } catch (error) {
    console.error('[OrderDetail] Prepare production photo share token error:', error)
    shareToken.value = ''
    shareTokenOrderId.value = ''
  }
}

function previewProductionPhoto(index: number) {
  const photos = order.value?.productionPhotos?.photos?.map((photo) => normalizeImageUrl(photo)).filter(Boolean) || []
  if (photos.length === 0) return
  uni.previewImage({
    current: index,
    urls: photos,
  })
}

async function saveAdminRemark() {
  if (!order.value || savingAdminRemark.value || !isAdminRemarkDirty.value) return

  savingAdminRemark.value = true
  uni.showLoading({ title: '保存中...' })
  try {
    const response = await updateAdminOrderRemark(order.value.id, normalizedRemarkDraft.value || null)
    if (response.code !== 0 || !response.data) {
      throw new Error(response.message || '保存失败')
    }

    order.value = {
      ...order.value,
      ...response.data,
      adminRemark: response.data.adminRemark ?? null,
    }
    remarkDraft.value = response.data.adminRemark || ''
    uni.showToast({
      title: '备注已保存',
      icon: 'success',
    })
  } catch (error: any) {
    console.error('[OrderDetail] Update admin remark error:', error)
    uni.showToast({
      title: error?.message || '保存失败',
      icon: 'none',
    })
  } finally {
    savingAdminRemark.value = false
    uni.hideLoading()
  }
}

function clearAdminRemark() {
  if (!canClearAdminRemark.value || savingAdminRemark.value) return

  uni.showModal({
    title: '清空备注',
    content: '确定要清空管理员备注吗？',
    success: async (res) => {
      if (!res.confirm) return
      remarkDraft.value = ''
      await saveAdminRemark()
    },
  })
}

async function confirmPayment() {
  if (!order.value) return

  uni.showModal({
    title: '确认收款',
    content: getOrderConfirmContent(order.value),
    success: async (res) => {
      if (res.confirm) {
        try {
          await confirmOfflinePayment(order.value.id, order.value.totalAmount || order.value.amountTotal || 0)
          uni.showToast({
            title: '收款成功',
            icon: 'success',
          })
          loadOrderDetail()
        } catch (error) {
          console.error('[OrderDetail] Confirm payment error:', error)
        }
      }
    },
  })
}

async function startProduction() {
  if (!order.value) return

  uni.showModal({
    title: '开始制作',
    content: '确认开始制作此订单？',
    success: async (res) => {
      if (res.confirm) {
        try {
          await request({
            url: `/admin/orders/${order.value.id}/start-production`,
            method: 'POST',
          })
          uni.showToast({
            title: '已开始制作',
            icon: 'success',
          })
          loadOrderDetail()
        } catch (error) {
          console.error('[OrderDetail] Start production error:', error)
        }
      }
    },
  })
}

async function shipOrder() {
  if (!order.value) return
  if (!order.value.address || !getOrderAddressPhone(order.value.address)) {
    uni.showToast({
      title: '请先补全收货地址和手机号',
      icon: 'none',
    })
    return
  }
  // 表单的初值由抽屉自己按订单带进来；每打开一次都是新的一张存根
  showShippingModal.value = true
}

/** 拉这一单所在的票（合并 / 拆包），没有就保持 null，走老渲染 */
async function loadShipment() {
  if (!orderId.value) return
  try {
    const response = await request({
      url: `/admin/orders/${orderId.value}/shipment`,
      method: 'GET',
      quiet: true,
      suppressErrorToast: true,
    })
    shipment.value = response?.data ?? null
  } catch (error) {
    shipment.value = null
  }
}

/** 这张单在这一票里承担多少运费（各包裹分摊之和） */
const shipmentOrderShare = computed(() => {
  const rows = shipment.value?.orders
  if (!Array.isArray(rows)) return null
  const hit = rows.find((row: any) => row.orderId === order.value?.id)
  return hit ? Number(hit.allocatedFee) : null
})

/** 打开「改运费」：带上当前值，省得员工重打一遍 */
/** 快递公司代码 → 名字（包裹列表里用） */
function carrierNameOf(code: string) {
  const hit = carriers.find((item) => item.code === code)
  return hit ? hit.name : code || '-'
}

function openFeePanel(packageRow?: any) {
  if (!order.value) return
  if (packageRow) {
    feePackageId.value = packageRow.id
    feeDraft.value = Number(packageRow.actualShippingFee).toFixed(2)
    feeVisible.value = true
    return
  }
  if (!canEditActualShippingFee.value) return
  feePackageId.value = ''
  feeDraft.value = Number(order.value.actualShippingFee).toFixed(2)
  feeVisible.value = true
}

function closeFeePanel() {
  feeVisible.value = false
  feeDraft.value = ''
  feePackageId.value = ''
}

async function saveShippingFee() {
  if (!order.value || savingFee.value) return

  const feeText = String(feeDraft.value || '').trim()
  if (!feeText) {
    uni.showToast({ title: '请填写实际运费', icon: 'none' })
    return
  }
  if (!/^\d+(\.\d{1,2})?$/.test(feeText)) {
    uni.showToast({ title: '运费最多两位小数，例如 12.50', icon: 'none' })
    return
  }

  const orderId = order.value.id
  savingFee.value = true
  try {
    if (feePackageId.value) {
      await request({
        url: `/admin/order-shipments/packages/${feePackageId.value}`,
        method: 'PATCH',
        data: { actualShippingFee: Number(feeText) },
      })
    } else {
      await request({
        url: `/admin/orders/${orderId}/shipping-fee`,
        method: 'PATCH',
        data: { actualShippingFee: Number(feeText) },
      })
    }
    feeVisible.value = false
    feeDraft.value = ''
    uni.showToast({ title: '运费已改', icon: 'success' })
    await loadOrderDetail()
  } catch (error: any) {
    uni.showToast({
      title: error?.message || '改运费失败',
      icon: 'none',
    })
  } finally {
    savingFee.value = false
  }
}

/**
 * 抽屉发完货：详情页这边只做两件事 —— 弹出「转发给顾客」兜底 + 刷新订单。
 * 「发货成功」的提示由抽屉自己弹，别在这里重复一遍。
 */
function onShipped(payload: {
  orderId: string
  noShipping: boolean
  carrierName: string
  trackingNumber: string
  coverImageUrl: string
}) {
  showShippingModal.value = false
  if (!payload.noShipping) {
    shippedShareOrderId.value = payload.orderId
    shippedShareTitle.value = `Setar赛文的食堂 已发货｜${payload.carrierName} ${payload.trackingNumber}`
    shippedShareImage.value = payload.coverImageUrl || ''
    showShippingShareFallback.value = true
  }
  loadOrderDetail()
}

/** 存根对不上时的出口：关掉抽屉，直接打开这单的地址编辑 */
function onFixAddress() {
  showShippingModal.value = false
  openEditAddressForm()
}

onShareAppMessage((event: any) => {
  const isSharePhotos = event?.target?.dataset?.shareType === 'photos'
  if (isSharePhotos && shareToken.value) {
    return {
      title: getProductionPhotosShareTitle(),
      path: `/pages/shared-photos/index?token=${shareToken.value}`,
      imageUrl: getProductionPhotosShareImageUrl(),
    }
  }

  const isShippingNotice = event?.target?.dataset?.shareType === 'shipping-notice'
  if (isShippingNotice && shippedShareOrderId.value) {
    return {
      title: shippedShareTitle.value,
      path: `/pages/order-shipping-notice/index?orderId=${shippedShareOrderId.value}`,
      imageUrl: shippedShareImage.value,
    }
  }

  return {
    title: 'Setar赛文的食堂 后台订单',
    path: `/pages/staff-orders/detail?id=${orderId.value}`,
  }
})

function openAmountPanel() {
  if (!order.value || !canAdjustAmount.value) return
  amountDraft.value = formatAmount(order.value.amountTotal || order.value.totalAmount)
  amountReason.value = ''
  amountVisible.value = true
}

function closeAmountPanel() {
  if (savingAmount.value) return
  amountVisible.value = false
}

async function saveAmountAdjustment() {
  if (!order.value || savingAmount.value) return
  const amount = Math.round(Number(amountDraft.value) * 100) / 100
  if (!Number.isFinite(amount) || amount < 0) {
    uni.showToast({
      title: '请输入正确金额',
      icon: 'none',
    })
    return
  }
  savingAmount.value = true
  try {
    await updateStaffCustomerServiceAmount(order.value.id, amount, amountReason.value || '手机工作台改价')
    uni.showToast({
      title: '改价已保存',
      icon: 'success',
    })
    amountVisible.value = false
    await loadOrderDetail()
  } catch (error: any) {
    uni.showToast({
      title: error?.message || '改价失败',
      icon: 'none',
    })
  } finally {
    savingAmount.value = false
  }
}

/**
 * 「最新版 ›」入口（2026-11-14，2026-11-15 修试吃装 404）。
 *
 * 订单项里冻的是**下单那一版**的食谱快照；老板 / 营养师后来改过配方时，
 * 员工要能直接翻到这道食谱的当前版本核对，不用再去食谱管理里搜。
 *
 * 但**试吃装不能给这个入口**：它的快照 `id` 是商品 ID，不是食谱编号，
 * 点进 /recipes/:id 必然 404；试吃装本身也是「一套几道菜」，没有单道食谱。
 * 判断收在 `resolveLatestRecipeId` 里，`isTastingPack` 作为订单级的兜底。
 *
 * 入口带 `pinRecipe=1`（2026-11-15）：目标页会跳过账号里已选的狗，
 * 首屏按「无狗」请求，打开的才是这单这道食谱的最新版；员工想按某只狗
 * 看时，在目标页手动点狗即可。
 */
function latestRecipeId(item: OrderItemDetail | null | undefined): string {
  return resolveLatestRecipeId(item?.recipeSnapshot, {
    tastingPackOrder: isTastingPack.value,
  })
}

function latestRecipeEntryVisible(item: OrderItemDetail | null | undefined): boolean {
  return Boolean(latestRecipeId(item))
}

function openLatestRecipe(item: OrderItemDetail | null | undefined) {
  const recipeId = latestRecipeId(item)
  if (!recipeId) return
  uni.navigateTo({
    url: `/pages/recipe-detail/index?recipeId=${encodeURIComponent(recipeId)}&pinRecipe=1`,
  })
}

function getPackageRows(item: OrderItemDetail): OrderPackagePlanItem[] {
  if (Array.isArray(item.packagePlan) && item.packagePlan.length > 0) {
    return item.packagePlan.map((row) => ({
      packageSpecG: readPositiveInteger(row.packageSpecG),
      packageCount: readPositiveInteger(row.packageCount),
    }))
  }
  return [
    {
      packageSpecG: readPositiveInteger(item.packageSpecG),
      packageCount: readPositiveInteger(item.packageCount),
    },
  ]
}

function openPackagePanel(item: OrderItemDetail) {
  if (!order.value || !canEditPackagePlan.value || !item.id) return
  packageEditingItemId.value = item.id
  packageTargetQuantityG.value = toNumber(item.quantityG)
  packageRows.value = getPackageRows(item).map((row) => ({
    packageSpecG: String(row.packageSpecG || ''),
    packageCount: String(row.packageCount || ''),
  }))
  packageVisible.value = true
}

function closePackagePanel() {
  if (savingPackage.value) return
  packageVisible.value = false
}

function addPackageRow() {
  packageRows.value.push({ packageSpecG: '', packageCount: '' })
}

function removePackageRow(index: number) {
  if (packageRows.value.length <= 1) return
  packageRows.value.splice(index, 1)
}

function normalizePackageDraftRows(): OrderPackagePlanItem[] | null {
  const rows = packageRows.value.map((row) => ({
    packageSpecG: readPositiveInteger(row.packageSpecG),
    packageCount: readPositiveInteger(row.packageCount),
  }))
  if (rows.some((row) => row.packageSpecG <= 0 || row.packageCount <= 0)) {
    uni.showToast({
      title: '请填写正确的克重和袋数',
      icon: 'none',
    })
    return null
  }
  if (Math.round(packageDraftTotalG.value) <= 0) {
    uni.showToast({
      title: '请填写新的分装规格',
      icon: 'none',
    })
    return null
  }
  return rows
}

async function savePackagePlan() {
  if (!order.value || !packageEditingItemId.value || savingPackage.value) return
  const packagePlan = normalizePackageDraftRows()
  if (!packagePlan) return
  savingPackage.value = true
  try {
    const response = await updateOrderItemPackagePlan(order.value.id, packageEditingItemId.value, packagePlan)
    const pricingEffect = response?.data?.pricingEffect || {}
    packageVisible.value = false
    await loadOrderDetail()
    if (pricingEffect.suggestedRefundAmount > 0 && canAdminRefund.value) {
      refundAmountDraft.value = formatAmount(pricingEffect.suggestedRefundAmount)
      refundReason.value = '订单规格更正退差价'
      refundVisible.value = true
      uni.showToast({
        title: '规格已更新，可退差价',
        icon: 'none',
      })
    } else if (pricingEffect.amountUpdated) {
      uni.showToast({
        title: '规格和价格已更新',
        icon: 'success',
      })
    } else if (pricingEffect.absorbedIncreaseAmount > 0) {
      uni.showToast({
        title: '规格已更新，差额由商家承担',
        icon: 'none',
      })
    } else {
      uni.showToast({
        title: '规格已更新',
        icon: 'success',
      })
    }
  } catch (error: any) {
    uni.showToast({
      title: error?.message || '规格保存失败',
      icon: 'none',
    })
  } finally {
    savingPackage.value = false
  }
}

function openSettlementAdjustmentForm() {
  if (!order.value || savingSettlementAdjustment.value) return
  const shortage = settlementShortageG.value
  settlementAdjustmentType.value = shortage > 0 ? 'REFUND' : 'EXTRA_PAYMENT'
  settlementAmountDraft.value =
    shortage > 0 && settlementSuggestedRefundAmount.value > 0
      ? formatAmount(settlementSuggestedRefundAmount.value)
      : ''
  settlementReasonDraft.value =
    shortage > 0
      ? `成品缺口 ${shortage}g，退差价`
      : settlementSurplusG.value > 0
        ? `成品余量 ${settlementSurplusG.value}g`
        : ''
  settlementVisibleToCustomer.value = true
  // 每次打开生成一个幂等键：弱网重试不会重复记账。
  settlementRequestId.value = `staff-adjust-${Date.now()}-${Math.random()
    .toString(36)
    .slice(2, 10)}`
  settlementFormVisible.value = true
}

function closeSettlementAdjustmentForm() {
  if (savingSettlementAdjustment.value) return
  settlementFormVisible.value = false
}

function onSettlementVisibleChange(event: any) {
  settlementVisibleToCustomer.value = Boolean(event?.detail?.value)
}

function settlementStatusText(status: string): string {
  const statusMap: Record<string, string> = {
    PENDING: '待处理',
    SETTLED: '已处理',
    CANCELLED: '已取消',
  }
  return statusMap[status] || status
}

function settlementAmountText(amount: number): string {
  const value = toNumber(amount)
  return `${value < 0 ? '退' : '补'} ¥${Math.abs(value).toFixed(2)}`
}

function settlementSourceText(createdBy?: string): string {
  if (createdBy === 'staff') return '员工录入'
  if (createdBy === 'admin') return '管理员录入'
  return '系统生成'
}

async function saveSettlementAdjustment() {
  if (!order.value || savingSettlementAdjustment.value) return
  const amount = Math.round(Number(settlementAmountDraft.value) * 100) / 100
  if (!Number.isFinite(amount) || amount <= 0) {
    uni.showToast({
      title: '请输入正确的金额',
      icon: 'none',
    })
    return
  }
  if (
    settlementAdjustmentType.value === 'REFUND' &&
    amount > toNumber(order.value.amountTotal || order.value.totalAmount)
  ) {
    uni.showToast({
      title: '退款金额不能超过订单实付',
      icon: 'none',
    })
    return
  }
  const reason = settlementReasonDraft.value.trim()
  if (!reason) {
    uni.showToast({
      title: '请填写调整原因',
      icon: 'none',
    })
    return
  }
  const isRefund = settlementAdjustmentType.value === 'REFUND'
  const signedAmount = isRefund ? -amount : amount
  const visible = settlementVisibleToCustomer.value

  uni.showModal({
    title: isRefund ? '确认记一笔退款' : '确认记一笔补收',
    content: [
      '这里只记账，不会直接退钱；退款仍走原退款流程。',
      `订单：${displayOrderNo.value}`,
      `金额：${isRefund ? '退' : '补'} ¥${formatAmount(amount)}`,
      visible ? '提交后顾客端会看到这条调整。' : '这条调整仅内部可见。',
    ].join('\n'),
    confirmText: '确认提交',
    success: async (res) => {
      if (!res.confirm || !order.value) return
      savingSettlementAdjustment.value = true
      try {
        await createOrderSettlementAdjustment(order.value.id, {
          amount: signedAmount,
          reason,
          adjustmentType: isRefund ? 'REFUND' : 'EXTRA_PAYMENT',
          visibleToCustomer: visible,
          requiresCustomerPayment: !isRefund,
          requestId: settlementRequestId.value || undefined,
        })
        uni.showToast({
          title: visible ? '已提交，顾客端已更新' : '已提交',
          icon: 'none',
        })
        settlementFormVisible.value = false
        await loadOrderFinancialSummary()
      } catch (error: any) {
        uni.showToast({
          title: error?.message || '提交失败',
          icon: 'none',
        })
      } finally {
        savingSettlementAdjustment.value = false
      }
    },
  })
}

function markSettlementAdjustmentHandled(
  adjustment: CustomerOrderFinancialSummary['adjustments'][number],
) {
  if (!order.value || !isAdminUser.value) return
  if (markingSettlementAdjustmentId.value) return
  uni.showModal({
    title: '标记已处理',
    content: [
      `确认「${adjustment.reason}」的 ${settlementAmountText(adjustment.amount)} 已经处理到位？`,
      '标记后顾客端不再提示；这里不会自动退钱。',
    ].join('\n'),
    confirmText: '确认处理',
    success: async (res) => {
      if (!res.confirm || !order.value) return
      markingSettlementAdjustmentId.value = adjustment.id
      try {
        await updateOrderSettlementAdjustmentStatus(
          order.value.id,
          adjustment.id,
          'SETTLED',
        )
        uni.showToast({
          title: '已标记处理',
          icon: 'none',
        })
        await loadOrderFinancialSummary()
      } catch (error: any) {
        uni.showToast({
          title: error?.message || '标记失败',
          icon: 'none',
        })
      } finally {
        markingSettlementAdjustmentId.value = ''
      }
    },
  })
}

function openRefundPanel() {
  if (!order.value || !canAdminRefund.value) return
  refundAmountDraft.value = formatAmount(order.value.amountTotal || order.value.totalAmount)
  refundReason.value = ''
  // 默认勾「同时停单」（2026-12-04）：全额退款通常就是不要这单了
  cancelOrderOnRefund.value = true
  refundVisible.value = true
}

function closeRefundPanel() {
  if (savingRefund.value) return
  refundVisible.value = false
}

async function saveRefundAdjustment() {
  if (!order.value || savingRefund.value || !canAdminRefund.value) return
  const refundAmount = Math.round(Number(refundAmountDraft.value) * 100) / 100
  const orderAmount = toNumber(order.value.amountTotal || order.value.totalAmount)
  if (!Number.isFinite(refundAmount) || refundAmount <= 0) {
    uni.showToast({
      title: '请输入正确退款金额',
      icon: 'none',
    })
    return
  }
  if (refundAmount > orderAmount) {
    uni.showToast({
      title: '退款金额不能超过订单金额',
      icon: 'none',
    })
    return
  }
  if (
    isLockedFreshFoodStage.value &&
    totalRefundedAmount.value + refundAmount + 0.005 >= orderAmount
  ) {
    uni.showToast({
      title: '进入采购后仅支持退差价（部分退款）；整单停单请走售后审批',
      icon: 'none',
      duration: 2800,
    })
    return
  }
  const reason =
    refundReason.value ||
    (refundAmount < orderAmount ? '管理员手机工作台退差价' : '管理员手机工作台主动退款')
  /** 退满整单 + 勾了停单 + 这单还没发出去 → 后端会把订单取消 */
  const willStopOrder = refundStopsOrderAvailable.value && cancelOrderOnRefund.value

  uni.showModal({
    title: refundAmount < orderAmount ? '确认退差价' : '确认退款',
    content: [
      '该操作不可撤销。',
      '确认后会直接调用微信原路退款。',
      `订单：${displayOrderNo.value}`,
      `金额：¥${formatAmount(refundAmount)}`,
      ...(willStopOrder
        ? ['退完会同时取消这张订单：采购 / 生产 / 发货都会停。']
        : []),
    ].join('\n'),
    confirmText: '确认退款',
    confirmColor: '#d93026',
    success: async (res) => {
      if (!res.confirm || !order.value) return
      savingRefund.value = true
      try {
        const response: any = await retryWechatRefund(
          order.value.id,
          refundAmount,
          reason,
          willStopOrder,
        )
        const stopped = Boolean(response?.data?.orderStopped)
        uni.showToast({
          title: stopped ? '退款成功，已停单' : '退款已发起',
          icon: 'none',
        })
        refundVisible.value = false
        await loadOrderDetail()
      } catch (error: any) {
        uni.showToast({
          title: error?.message || '退款失败',
          icon: 'none',
        })
      } finally {
        savingRefund.value = false
      }
    },
  })
}

function editDogProfile() {
  const dogId = currentDogId.value
  if (!dogId) {
    uni.showToast({
      title: '狗狗档案不存在',
      icon: 'none',
    })
    return
  }
  uni.navigateTo({
    url: `/pages/dog-create/index?dogId=${encodeURIComponent(dogId)}`,
  })
}

async function openDogSwitcher() {
  if (!orderId.value) return
  dogSwitcherVisible.value = true
  dogLoading.value = true
  try {
    const response = await listOrderCustomerDogs(orderId.value)
    customerDogs.value = Array.isArray(response.data) ? response.data : []
  } catch (error: any) {
    uni.showToast({
      title: error?.message || '狗狗档案加载失败',
      icon: 'none',
    })
  } finally {
    dogLoading.value = false
  }
}

function closeDogSwitcher() {
  if (switchingDog.value) return
  dogSwitcherVisible.value = false
}

async function switchOrderDog(dogId: string) {
  if (!orderId.value || switchingDog.value || dogId === currentDogId.value) return
  switchingDog.value = true
  try {
    await switchExistingOrderDog(orderId.value, dogId)
    uni.showToast({
      title: '狗狗已切换',
      icon: 'success',
    })
    dogSwitcherVisible.value = false
    await loadOrderDetail()
  } catch (error: any) {
    uni.showToast({
      title: error?.message || '切换失败',
      icon: 'none',
    })
  } finally {
    switchingDog.value = false
  }
}

async function adminRefundOrder() {
  openRefundPanel()
}

async function loadCustomerAddresses() {
  if (!orderId.value) return
  addressLoading.value = true
  try {
    const response = await listOrderCustomerAddresses(orderId.value)
    customerAddresses.value = response.data || []
  } catch (error) {
    console.error('[OrderDetail] Load customer addresses error:', error)
    uni.showToast({
      title: '地址加载失败',
      icon: 'none',
    })
  } finally {
    addressLoading.value = false
  }
}

async function openAddressSelect() {
  if (!canEditAddress.value) return
  addressSelectVisible.value = true
  await loadCustomerAddresses()
}

function closeAddressSelect() {
  addressSelectVisible.value = false
}

async function selectCustomerAddress(address: StaffOrderAddress) {
  if (!orderId.value || savingAddress.value) return
  savingAddress.value = true
  try {
    await bindExistingOrderAddress(orderId.value, address.id)
    uni.showToast({
      title: '地址已绑定',
      icon: 'success',
    })
    addressSelectVisible.value = false
    await loadOrderDetail()
  } catch (error) {
    console.error('[OrderDetail] Bind address error:', error)
  } finally {
    savingAddress.value = false
  }
}

function resetAddressForm() {
  addressForm.value = {
    recipientName: '',
    phone: '',
    province: '',
    city: '',
    district: '',
    detail: '',
    isDefault: false,
  }
  addressRegionValue.value = []
  editingAddressId.value = ''
}

function openCreateAddressForm() {
  if (!canEditAddress.value) return
  addressFormMode.value = 'create'
  resetAddressForm()
  addressFormVisible.value = true
}

function openCreateAddressFormFromSelect() {
  closeAddressSelect()
  openCreateAddressForm()
}

function openEditAddressForm() {
  if (!canEditAddress.value || !order.value?.address) return
  const address = order.value.address
  addressFormMode.value = 'edit'
  editingAddressId.value = address.id || order.value.addressId || ''
  addressForm.value = {
    recipientName: address.recipientName || '',
    phone: getOrderAddressPhone(address),
    province: address.region?.province || '',
    city: address.region?.city || '',
    district: address.region?.district || '',
    detail: getOrderAddressDetail(address),
    isDefault: false,
  }
  addressRegionValue.value = [addressForm.value.province, addressForm.value.city, addressForm.value.district].filter(
    Boolean,
  )
  addressFormVisible.value = true
}

function closeAddressForm() {
  if (savingAddress.value) return
  addressFormVisible.value = false
}

function onAddressRegionChange(event: any) {
  const value = event.detail.value || []
  addressRegionValue.value = value
  addressForm.value.province = value[0] || ''
  addressForm.value.city = value[1] || ''
  addressForm.value.district = value[2] || ''
}

function onAddressDefaultChange(event: any) {
  addressForm.value.isDefault = !!event.detail.value
}

function validateAddressForm(): boolean {
  const form = addressForm.value
  if (!form.recipientName || !form.phone || !form.province || !form.city || !form.district || !form.detail) {
    uni.showToast({
      title: '请填写完整收货地址',
      icon: 'none',
    })
    return false
  }
  return true
}

async function saveAddressForm() {
  if (!orderId.value || savingAddress.value || !validateAddressForm()) return

  const form = addressForm.value
  const payload = {
    recipientName: form.recipientName,
    phone: form.phone,
    region: {
      province: form.province,
      city: form.city,
      district: form.district,
    },
    detail: form.detail,
    isDefault: form.isDefault,
  }

  savingAddress.value = true
  try {
    if (addressFormMode.value === 'edit' && editingAddressId.value) {
      await updateOrderCustomerAddress(orderId.value, editingAddressId.value, payload)
    } else {
      await createOrderCustomerAddress(orderId.value, payload)
    }
    uni.showToast({
      title: '地址已保存',
      icon: 'success',
    })
    addressFormVisible.value = false
    await loadOrderDetail()
  } catch (error) {
    console.error('[OrderDetail] Save address error:', error)
  } finally {
    savingAddress.value = false
  }
}
</script>

<style scoped lang="scss">
.order-detail {
  min-height: 100vh;
  background-color: #fbfcf7;
  padding-bottom: 40rpx;
}

// 加载和错误状态
.loading-state,
.error-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: 120rpx 0;
}

.loading-text,
.error-text {
  font-size: 28rpx;
  color: #6b6653;
  margin-top: 24rpx;
}

.error-icon {
  font-size: 120rpx;
}

.retry-btn {
  margin-top: 32rpx;
  padding: 16rpx 48rpx;
  background-color: #1e3a2f;
  color: #f3eddd;
  border-radius: 8rpx;
  font-size: 28rpx;
}

// 详情内容
.detail-content {
  padding-bottom: 40rpx;
}

// 状态头部
.status-header {
  padding: 48rpx 32rpx;
}

.status-info {
  display: flex;
  flex-direction: column;
  gap: 12rpx;
}

.status-text {
  font-size: 48rpx;
  font-weight: bold;
  color: #f3eddd;
}

.order-id-text {
  font-size: 28rpx;
  color: #f3eddd;
}

// 通用区块
.section {
  background-color: #fbfcf7;
  margin: 24rpx 32rpx;
  border-radius: 16rpx;
  padding: 32rpx;
  box-shadow: 0 2rpx 8rpx rgba(30, 46, 36, 0.06);
}

.section-title {
  font-size: 32rpx;
  font-weight: bold;
  color: #26261f;
  margin-bottom: 24rpx;
}

.section-title.compact {
  margin-bottom: 4rpx;
}

.section-title-row {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  gap: 20rpx;
  margin-bottom: 24rpx;
}

.section-subtitle,
.address-meta {
  display: block;
  font-size: 24rpx;
  color: #6b6653;
  line-height: 1.5;
}

// 信息列表
.info-list {
  display: flex;
  flex-direction: column;
  gap: 24rpx;
}

.info-item {
  display: flex;
  justify-content: space-between;
  align-items: center;
}

.info-label {
  font-size: 28rpx;
  color: #26261f;
}

.info-value {
  font-size: 28rpx;
  color: #26261f;
  font-weight: 500;
}

.info-value-with-action {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 16rpx;
}

.info-value-with-action .info-value {
  min-width: 0;
  text-align: right;
  word-break: break-all;
}

.action-link {
  margin-left: 16rpx;
  font-size: 24rpx;
  color: #b08d4f;
}

.inline-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 16rpx;
  margin-top: 24rpx;
}

// 商品卡片
.product-card {
  display: flex;
  gap: 24rpx;
}

.product-cover {
  width: 160rpx;
  height: 160rpx;
  border-radius: 12rpx;
  flex-shrink: 0;
}

.product-info {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 12rpx;
}

.product-name {
  font-size: 30rpx;
  font-weight: 500;
  color: #26261f;
}

.product-specs {
  display: flex;
  flex-direction: column;
  gap: 8rpx;
}

.spec-item {
  font-size: 26rpx;
  color: #26261f;
}

.usage-summary {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 16rpx;
}

.usage-stat {
  padding: 18rpx;
  border-radius: 10rpx;
  background-color: #eef2e4;
}

.usage-label,
.usage-item-meta,
.ingredient-type {
  display: block;
  font-size: 24rpx;
  color: #6b6653;
  line-height: 1.45;
}

.usage-value {
  display: block;
  margin-top: 6rpx;
  font-size: 28rpx;
  color: #26261f;
  font-weight: 700;
}

.usage-item {
  padding: 20rpx 0;
  border-bottom: 1rpx solid #eef1e2;
}

.mini-inline-btn {
  width: 180rpx;
  height: 58rpx;
  margin: 16rpx 0 0;
  border-radius: 8rpx;
  border: 2rpx solid #e5e8d4;
  background-color: #fbfcf7;
  color: #b08d4f;
  font-size: 24rpx;
  display: flex;
  align-items: center;
  justify-content: center;
}

.mini-inline-btn::after {
  border: none;
}

.usage-item:last-child {
  border-bottom: none;
}

.usage-item-title,
.ingredient-title,
.dog-option-name {
  display: block;
  font-size: 28rpx;
  color: #26261f;
  font-weight: 700;
  line-height: 1.45;
}

.ingredient-summary {
  margin-top: 20rpx;
  padding-top: 20rpx;
  border-top: 1rpx solid #eef1e2;
}

.ingredient-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 88rpx 150rpx;
  gap: 12rpx;
  align-items: center;
  padding: 14rpx 0;
  border-bottom: 1rpx solid #eef1e2;
}

.ingredient-row:last-child {
  border-bottom: none;
}

.ingredient-name {
  min-width: 0;
  font-size: 25rpx;
  color: #26261f;
  line-height: 1.45;
}

.ingredient-amount {
  font-size: 25rpx;
  color: #26261f;
  font-weight: 700;
  text-align: right;
}

.production-photo-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 12rpx;
}

.production-photo {
  width: 100%;
  height: 156rpx;
  border-radius: 10rpx;
  background-color: #eef2e4;
}

.photo-share-btn {
  flex-shrink: 0;
  min-width: 150rpx;
}

.remark-section {
  display: flex;
  flex-direction: column;
  gap: 20rpx;
}

.remark-section .section-title {
  margin-bottom: 0;
}

.remark-textarea {
  width: 100%;
  height: 200rpx;
  min-height: 200rpx;
  padding: 24rpx;
  box-sizing: border-box;
  border: 2rpx solid #eef1e2;
  border-radius: 12rpx;
  background-color: #eef2e4;
  font-size: 28rpx;
  line-height: 1.6;
  color: #26261f;
}

.remark-meta {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  gap: 24rpx;
}

.remark-hint {
  flex: 1;
  font-size: 24rpx;
  color: #6b6653;
  line-height: 1.5;
}

.remark-count {
  font-size: 24rpx;
  color: #6b6653;
  white-space: nowrap;
}

.remark-actions {
  display: flex;
  gap: 16rpx;
}

.remark-btn {
  flex: 1;
  height: 80rpx;
  line-height: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  box-sizing: border-box;
  border-radius: 12rpx;
  font-size: 28rpx;
  border: none;
}

.remark-btn.primary {
  background-color: #1e3a2f;
  color: #f3eddd;
}

.remark-btn.secondary {
  background-color: #fbfcf7;
  color: #b08d4f;
  border: 2rpx solid #e5e8d4;
}

.remark-btn[disabled] {
  opacity: 0.5;
}

.remark-btn::after {
  border: none;
}

// 地址卡片
.address-card {
  display: flex;
  flex-direction: column;
  gap: 12rpx;
}

.address-header {
  display: flex;
  align-items: center;
  gap: 16rpx;
}

.recipient-name {
  font-size: 30rpx;
  font-weight: 500;
  color: #26261f;
}

.recipient-phone {
  font-size: 26rpx;
  color: #26261f;
}

.address-text {
  font-size: 26rpx;
  color: #26261f;
  line-height: 1.6;
}

.address-empty {
  padding: 8rpx 0;
}

.address-empty-text,
.address-lock-hint {
  font-size: 26rpx;
  color: #6b6653;
}

.address-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 16rpx;
  margin-top: 20rpx;
}
.address-actions .address-action-btn {
  flex: 1 0 44%;
  margin: 0;
}

.address-action-btn {
  min-width: 180rpx;
  height: 64rpx;
  padding: 0 24rpx;
  border-radius: 10rpx;
  font-size: 26rpx;
  display: flex;
  align-items: center;
  justify-content: center;

  &.primary {
    background-color: #1e3a2f;
    color: #f3eddd;
  }

  &.secondary {
    background-color: #fbfcf7;
    color: #b08d4f;
    border: 2rpx solid #e5e8d4;
  }

  &.full {
    width: 100%;
    margin-top: 20rpx;
  }

  &::after {
    border: none;
  }
}

.default-tag {
  padding: 2rpx 10rpx;
  border-radius: 6rpx;
  background-color: #eef2e4;
  color: #b08d4f;
  font-size: 22rpx;
}

.modal-mask {
  position: fixed;
  inset: 0;
  z-index: 99;
  background-color: rgba(0, 0, 0, 0.45);
  display: flex;
  align-items: flex-end;
}

.modal-panel {
  width: 100%;
  max-height: 82vh;
  overflow-y: auto;
  background-color: #fbfcf7;
  border-radius: 24rpx 24rpx 0 0;
  padding: 32rpx;
  box-sizing: border-box;
}

.address-form-panel {
  padding-bottom: 48rpx;
}

.modal-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 28rpx;
}

.modal-title {
  font-size: 32rpx;
  font-weight: 600;
  color: #26261f;
}

.modal-close {
  width: 56rpx;
  height: 56rpx;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 44rpx;
  color: #6b6653;
}

.modal-loading,
.modal-empty {
  min-height: 180rpx;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 24rpx;
  color: #6b6653;
  font-size: 28rpx;
}

.address-select-list {
  display: flex;
  flex-direction: column;
  gap: 18rpx;
}

.address-option-group {
  display: flex;
  flex-direction: column;
  gap: 14rpx;
}

.address-group-title {
  font-size: 25rpx;
  color: #6b6653;
  font-weight: 700;
}

.address-select-item {
  padding: 24rpx;
  border-radius: 12rpx;
  border: 2rpx solid #eef1e2;
}

.dog-option-list {
  display: flex;
  flex-direction: column;
  gap: 16rpx;
}

.dog-option {
  padding: 22rpx;
  border-radius: 12rpx;
  border: 2rpx solid #eef1e2;
  background-color: #fbfcf7;
}

.dog-option.active {
  border-color: #1e3a2f;
  background-color: #eef2e4;
}

.dog-option-meta {
  display: block;
  margin-top: 6rpx;
  font-size: 24rpx;
  color: #6b6653;
}

.package-total-row {
  display: flex;
  justify-content: space-between;
  gap: 16rpx;
  margin-bottom: 20rpx;
}

.package-row {
  display: flex;
  align-items: center;
  gap: 12rpx;
  margin-bottom: 16rpx;
}

.package-input {
  flex: 1;
  min-width: 0;
  height: 70rpx;
  padding: 0 18rpx;
  border: 2rpx solid #eef1e2;
  border-radius: 10rpx;
  background-color: #fbfcf7;
  font-size: 26rpx;
  color: #26261f;
  box-sizing: border-box;
}

.package-separator {
  font-size: 24rpx;
  color: #6b6653;
}

.package-remove-btn {
  width: 58rpx;
  height: 58rpx;
  padding: 0;
  border-radius: 50%;
  background-color: #f8e8e2;
  color: #b4553f;
  font-size: 30rpx;
  display: flex;
  align-items: center;
  justify-content: center;
}

.package-remove-btn::after {
  border: none;
}

.form-item {
  margin-bottom: 24rpx;
}

.form-label {
  display: block;
  margin-bottom: 12rpx;
  font-size: 26rpx;
  color: #26261f;
  font-weight: 500;
}

.form-input,
.form-picker,
.form-textarea {
  width: 100%;
  box-sizing: border-box;
  border: 2rpx solid #eef1e2;
  border-radius: 10rpx;
  background-color: #fbfcf7;
  font-size: 28rpx;
  color: #26261f;
}

.form-input,
.form-picker {
  height: 76rpx;
  padding: 0 20rpx;
}

.form-picker {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.form-textarea {
  min-height: 150rpx;
  padding: 18rpx 20rpx;
}

.form-placeholder,
.picker-arrow {
  color: #6b6653;
}

.form-switch-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin: 12rpx 0 28rpx;
}

.address-save-btn {
  width: 100%;
  height: 82rpx;
  border-radius: 12rpx;
  background-color: #1e3a2f;
  color: #f3eddd;
  font-size: 30rpx;

  &::after {
    border: none;
  }
}



// 费用列表
.fee-list {
  display: flex;
  flex-direction: column;
  gap: 16rpx;
}

.fee-item {
  display: flex;
  justify-content: space-between;
  align-items: center;

  &.total {
    padding-top: 16rpx;
    border-top: 2rpx solid #eef1e2;
  }
}

.fee-label {
  font-size: 28rpx;
  color: #26261f;
}

.fee-value {
  font-size: 32rpx;
  font-weight: bold;
  color: #26261f;

  .fee-item.total & {
    font-size: 36rpx;
    color: #b4553f;
  }
}

// 操作区块
.action-section {
  background-color: #fbfcf7;
  margin: 24rpx 32rpx;
  border-radius: 16rpx;
  padding: 32rpx;
  box-shadow: 0 2rpx 8rpx rgba(30, 46, 36, 0.06);
  display: flex;
  flex-direction: column;
  gap: 16rpx;
}

.action-btn {
  width: 100%;
  height: 80rpx;
  border-radius: 12rpx;
  font-size: 30rpx;
  border: none;
  display: flex;
  align-items: center;
  justify-content: center;

  &.primary {
    background-color: #1e3a2f;
    color: #f3eddd;
  }

  &.orange {
    background-color: #b08d4f;
    color: #f3eddd;
  }

  &.cyan {
    background-color: #1e3a2f;
    color: #f3eddd;
  }

  &.green {
    background-color: #1e3a2f;
    color: #f3eddd;
  }

  &.red {
    background-color: #b4553f;
    color: #f3eddd;
  }

  &::after {
    border: none;
  }
}

/* ===== 2026-10-30 改版：状态头 / 进度线 / 主操作 / 售后卡 ===== */

.hero {
  margin: 24rpx 32rpx 0;
  border-radius: 28rpx;
  padding: 28rpx 30rpx 24rpx;
  background: linear-gradient(135deg, #1e3a2f 0%, #2b5040 100%);
}
.hero.is-exception {
  background: linear-gradient(135deg, #8e2a20 0%, #c0392b 100%);
}
.hero.is-cancelled {
  background: linear-gradient(135deg, #6b7280 0%, #8b93a1 100%);
}
.hero-row { display: flex; align-items: flex-start; justify-content: space-between; }
.hero-main { flex: 1; min-width: 0; }
.hero-status { display: block; font-size: 44rpx; font-weight: 700; color: #fff; }
.hero-sub { display: block; margin-top: 8rpx; font-size: 22rpx; line-height: 1.5; color: rgba(255, 255, 255, 0.78); }
.hero-no-row { display: flex; align-items: center; gap: 12rpx; margin-top: 10rpx; }
.hero-no { font-size: 20rpx; color: rgba(255, 255, 255, 0.55); font-family: Menlo, Consolas, monospace; }
.hero-copy {
  padding: 2rpx 12rpx; border-radius: 16rpx; font-size: 18rpx;
  color: rgba(255, 255, 255, 0.85); background: rgba(255, 255, 255, 0.16);
}
.hero-tag {
  flex: none; margin-left: 16rpx; padding: 6rpx 16rpx; border-radius: 40rpx;
  background: rgba(255, 255, 255, 0.18); color: #fff; font-size: 20rpx; white-space: nowrap;
}

.steps { display: flex; margin-top: 28rpx; }
.step { flex: 1; position: relative; }
.step-line { position: absolute; left: 0; right: 0; top: 8rpx; height: 3rpx; background: rgba(255, 255, 255, 0.22); }
.step.done .step-line { background: rgba(255, 255, 255, 0.9); }
.step-dot {
  width: 18rpx; height: 18rpx; border-radius: 50%;
  background: rgba(255, 255, 255, 0.32); position: relative; z-index: 1; margin-bottom: 14rpx;
}
.step.done .step-dot { background: #fff; }
.step.current .step-dot { background: #fff; box-shadow: 0 0 0 8rpx rgba(255, 255, 255, 0.22); }
.step-name { display: block; font-size: 20rpx; color: rgba(255, 255, 255, 0.55); }
.step.done .step-name, .step.current .step-name { color: #fff; }
.step-time { display: block; margin-top: 2rpx; font-size: 18rpx; color: rgba(255, 255, 255, 0.5); }
.step.done .step-time { color: rgba(255, 255, 255, 0.72); }

.action-bar { display: flex; gap: 16rpx; margin: 20rpx 32rpx 0; }
.action-bar .action-btn { width: auto; flex: 1; height: 88rpx; border-radius: 22rpx; font-size: 30rpx; font-weight: 600; }
.action-bar .action-btn.primary { background: #1e3a2f; color: #fff; }
.action-bar .action-btn.ghost {
  flex: none; width: 150rpx; background: #fff; color: #2b5040;
  border: 1rpx solid #dfe4e1; font-size: 24rpx; font-weight: 400;
}
.stage-hint {
  margin: 20rpx 32rpx 0; padding: 20rpx 24rpx; border-radius: 20rpx;
  background: #eef2ef; color: #5d6a64; font-size: 22rpx; line-height: 1.6;
}

.aftersale-card {
  margin: 20rpx 32rpx 0; padding: 24rpx 26rpx;
  background: #fff; border: 1rpx solid #f3d9d4; border-radius: 24rpx;
}
.aftersale-head { display: flex; align-items: center; justify-content: space-between; }
.aftersale-title { font-size: 26rpx; font-weight: 600; color: #c0392b; }
.aftersale-state { padding: 4rpx 16rpx; border-radius: 20rpx; background: #fdecea; color: #c0392b; font-size: 20rpx; }
.aftersale-state.settled { background: #eef6f0; color: #2e7d4f; }
.aftersale-row { display: flex; margin-top: 14rpx; }
.aftersale-k { width: 72rpx; flex: none; font-size: 22rpx; color: #a08b88; }
.aftersale-v { flex: 1; font-size: 24rpx; color: #4a3b39; line-height: 1.5; }

.voided-bar { margin: 20rpx 32rpx 0; padding: 20rpx 24rpx; border-radius: 20rpx; background: #f1f2f4; }
.voided-title { display: block; font-size: 26rpx; font-weight: 600; color: #5b636e; }
.voided-reason { display: block; margin-top: 6rpx; font-size: 22rpx; color: #8b93a1; }
.is-voided .card-voided { opacity: 0.55; }

.card {
  margin: 20rpx 32rpx; padding: 26rpx 28rpx;
  background: #fff; border-radius: 24rpx;
  box-shadow: 0 2rpx 8rpx rgba(30, 46, 36, 0.06);
}
.card-title { display: flex; align-items: center; gap: 14rpx; font-size: 28rpx; font-weight: 600; color: #1e3a2f; }
.card-title::before { content: ""; width: 6rpx; height: 24rpx; border-radius: 4rpx; background: #1e3a2f; }
.card-note { margin-left: auto; font-size: 20rpx; font-weight: 400; color: #909399; }
.card-title-row { display: flex; align-items: center; justify-content: space-between; }

.product { display: flex; gap: 20rpx; margin-top: 20rpx; }
.product-cover { width: 120rpx; height: 120rpx; border-radius: 18rpx; flex: none; }
.product-cover.placeholder {
  display: flex; align-items: center; justify-content: center;
  background: linear-gradient(135deg, #d8e6d9, #b7cfba); color: #1e3a2f; font-size: 32rpx;
}
.product-info { flex: 1; min-width: 0; }
.product-name-row { display: flex; align-items: center; flex-wrap: wrap; gap: 10rpx; }
.product-name { font-size: 30rpx; font-weight: 600; color: #1f2d27; }
.product-for { display: flex; align-items: center; gap: 12rpx; margin-top: 8rpx; font-size: 22rpx; color: #909399; }
/* 「最新版 ›」：跟食谱名同一行的浅色小胶囊，不抢主体信息 */
.latest-recipe-link { flex: none; padding: 2rpx 14rpx; border-radius: 16rpx; background: #eef2ef; color: #2b5040; font-size: 20rpx; line-height: 1.7; }
/* 一单多道食谱时，标题和入口左右分开 */
.usage-item-head { display: flex; align-items: center; justify-content: space-between; gap: 12rpx; }
.specs { display: flex; flex-wrap: wrap; gap: 10rpx; margin-top: 12rpx; }
.spec { padding: 4rpx 14rpx; border-radius: 10rpx; background: #f4f6f5; color: #5a6560; font-size: 20rpx; }

/* 顾客备注：提醒客服别漏看，所以给个浅黄底 */
.customer-note {
  display: flex;
  align-items: flex-start;
  gap: 12rpx;
  margin-top: 14rpx;
  padding: 12rpx 16rpx;
  border-radius: 12rpx;
  background: #fff8e6;
  border-left: 6rpx solid #e6a23c;
}
.customer-note-label { flex: none; font-size: 22rpx; font-weight: 600; color: #9a6a00; }
.customer-note-text { flex: 1; min-width: 0; font-size: 22rpx; line-height: 1.6; color: #4a3a12; word-break: break-word; }

.usage { display: flex; margin-top: 22rpx; padding-top: 20rpx; border-top: 1rpx solid #f2f3f5; }
.usage .usage-stat { flex: 1; text-align: center; }
.usage .usage-value { display: block; font-size: 28rpx; font-weight: 600; color: #1e3a2f; }
.usage .usage-label { display: block; margin-top: 6rpx; font-size: 20rpx; color: #909399; }

.kv { display: flex; align-items: flex-start; margin-top: 18rpx; }
.kv-key { width: 80rpx; flex: none; font-size: 22rpx; color: #909399; }
.kv-value { flex: 1; font-size: 24rpx; color: #303133; line-height: 1.6; }
.kv-sub { margin-left: 8rpx; color: #909399; font-size: 22rpx; }
.kv-value.muted { color: #b0b4bb; }
/* 订单信息：预约制作日要一眼看到，键名留够宽度，日期放大加粗 */
.order-info-card .kv-key { width: 150rpx; }
.production-date { font-size: 28rpx; font-weight: 600; color: #1e3a2f; }
.production-date.muted { font-size: 24rpx; font-weight: 400; }
.kv-action { flex: none; margin-left: 12rpx; font-size: 20rpx; color: #2b5040; }
/* 管理员改期：小圆角按钮，日期旁边一眼看得见，不抢日期本身的注意力 */
.production-date-picker { flex: none; margin-left: 16rpx; }
.production-date-picker .kv-action {
  display: inline-block; margin-left: 0; padding: 4rpx 18rpx;
  border-radius: 999rpx; border: 1rpx solid #c9d6cc; background: #f5f8f5;
  font-size: 20rpx; font-weight: 600; color: #2b5040;
}

.fee { display: flex; justify-content: space-between; padding: 12rpx 0; font-size: 24rpx; }
.fee-key { color: #606266; }
.fee-value { color: #303133; }
.fee.total { margin-top: 6rpx; padding-top: 18rpx; border-top: 1rpx solid #f2f3f5; }
.fee.total .fee-key { font-weight: 600; color: #1e3a2f; }
.fee.total .fee-value { font-size: 30rpx; font-weight: 700; color: #1e3a2f; }
/* 已退 / 退款后实收（2026-12-04）：退款用红色，跟加项一眼分开 */
.fee.refunded .fee-value { color: #c0392b; font-weight: 600; }
.fee.refunded { margin-top: 6rpx; padding-top: 14rpx; border-top: 1rpx dashed #f2f3f5; }

/* 全额退款停单开关（2026-12-04） */
.stop-order-row { display: flex; align-items: flex-start; margin-top: 20rpx; }
.stop-order-check {
  flex: none;
  width: 30rpx;
  height: 30rpx;
  margin: 4rpx 14rpx 0 0;
  border: 2rpx solid #c0c4cc;
  border-radius: 6rpx;
  box-sizing: border-box;
}
.stop-order-check.on { border-color: #1e3a2f; background: #1e3a2f; }
.stop-order-check.on::after {
  content: '';
  display: block;
  width: 8rpx;
  height: 15rpx;
  margin: 3rpx auto 0;
  border-right: 3rpx solid #fff;
  border-bottom: 3rpx solid #fff;
  transform: rotate(45deg);
}
.stop-order-label { flex: 1; font-size: 24rpx; color: #303133; line-height: 1.5; }

.ship-type-row { display: flex; gap: 16rpx; }
.ship-type-option {
  flex: 1; height: 72rpx; border-radius: 12rpx; line-height: 72rpx; text-align: center;
  background: #f5f6f8; color: #606266; font-size: 26rpx; border: 2rpx solid transparent;
}
.ship-type-option.active { background: #e8f1ec; color: #1e3a2f; border-color: #1e3a2f; font-weight: 600; }

.ship-row { display: flex; align-items: center; margin-top: 18rpx; padding: 18rpx 20rpx; background: #f7f9f8; border-radius: 16rpx; }
.ship-main { flex: 1; min-width: 0; }
.ship-carrier { display: block; font-size: 22rpx; color: #5a6560; }
.ship-no { display: block; margin-top: 4rpx; font-size: 26rpx; font-weight: 600; color: #1f2d27; font-family: Menlo, Consolas, monospace; }
.ship-copy { flex: none; padding: 8rpx 20rpx; border: 1rpx solid #dfe4e1; border-radius: 30rpx; background: #fff; font-size: 20rpx; color: #2b5040; }
.ship-meta { display: flex; justify-content: space-between; margin-top: 12rpx; font-size: 20rpx; color: #909399; }
/* 改运费（2026-11-07）：挂在运费后面，22rpx 高的小胶囊，别抢「复制单号」的位置 */
.ship-fee { display: flex; align-items: center; gap: 12rpx; }
.ship-fee-edit { flex: none; padding: 4rpx 16rpx; border: 1rpx solid #dfe4e1; border-radius: 20rpx; background: #fff; color: #2b5040; }

.danger-zone { margin: 32rpx 32rpx 0; padding-top: 24rpx; border-top: 1rpx solid #f0f1f2; text-align: center; }
.danger-btn { font-size: 24rpx; color: #c0392b; }

/* ===== 线下退款登记（2026-11-19）===== */
.offline-refund-summary { margin-top: 16rpx; font-size: 22rpx; color: #6b6653; }
.offline-refund-summary-sep { margin-left: 6rpx; }
.modal-summary { margin-bottom: 20rpx; padding: 12rpx 16rpx; border-radius: 10rpx; background: #f4f7f2; }
.offline-refund-list { margin-top: 12rpx; }
.offline-refund-row { display: flex; align-items: center; gap: 16rpx; padding: 14rpx 0; border-bottom: 1rpx solid #f2f3f5; }
.offline-refund-row:last-child { border-bottom: none; }
.offline-refund-date { flex: none; font-size: 22rpx; color: #6b6653; }
.offline-refund-method { flex: none; padding: 2rpx 12rpx; border-radius: 999rpx; background: #eef2e4; color: #2b5040; font-size: 20rpx; }
.offline-refund-amount { margin-left: auto; font-size: 26rpx; font-weight: 700; color: #b4553f; }
.offline-refund-empty { margin-top: 12rpx; font-size: 22rpx; color: #909399; }
.offline-refund-entry { margin-top: 18rpx; }
.offline-refund-method-options { display: flex; flex-wrap: wrap; gap: 12rpx; }
.offline-refund-method-option { padding: 10rpx 24rpx; border: 1rpx solid #dfe4e1; border-radius: 999rpx; font-size: 24rpx; color: #5a6560; }
.offline-refund-method-option.active { border-color: #1e3a2f; background: #e8f1ec; color: #1e3a2f; font-weight: 600; }

.section-subtitle { display: block; margin-top: 8rpx; font-size: 20rpx; color: #909399; }

/* ===== 成品调整（2026-10-31）===== */
.settlement-metrics { display: flex; gap: 12rpx; margin-top: 18rpx; }
.settlement-metric {
  flex: 1; padding: 14rpx 16rpx; border-radius: 12rpx;
  background: #f4f7f2; text-align: center;
}
.settlement-metric-label { display: block; font-size: 20rpx; color: #6b6653; }
.settlement-metric-value { display: block; margin-top: 6rpx; font-size: 28rpx; font-weight: 700; color: #1e3a2f; }
.settlement-metric-value.warning { color: #b4553f; }
.settlement-hint { display: block; margin-top: 14rpx; font-size: 22rpx; line-height: 1.6; color: #6b6653; }
.settlement-list { margin-top: 8rpx; }
.settlement-item {
  display: flex; align-items: center; gap: 16rpx;
  margin-top: 12rpx; padding: 16rpx 18rpx; border-radius: 12rpx; background: #f7f9f8;
}
.settlement-item-main { flex: 1; min-width: 0; }
.settlement-item-reason { display: block; font-size: 24rpx; color: #26261f; line-height: 1.5; }
.settlement-item-meta { display: block; margin-top: 4rpx; font-size: 20rpx; color: #909399; }
.settlement-item-side { flex: none; text-align: right; }
.settlement-item-amount { display: block; font-size: 26rpx; font-weight: 700; }
.settlement-item-amount.refund { color: #b4553f; }
.settlement-item-amount.extra { color: #8a6b33; }
.settlement-mark-btn {
  margin-top: 8rpx; padding: 6rpx 14rpx; border: 1rpx solid #1e3a2f; border-radius: 999rpx;
  background: #fff; color: #1e3a2f; font-size: 20rpx; line-height: 1.4;
}
.settlement-actions { margin-top: 18rpx; }
.settlement-form { margin-top: 18rpx; padding-top: 18rpx; border-top: 1rpx solid #f0f1f2; }
.settlement-type-row { display: flex; gap: 12rpx; margin-bottom: 16rpx; }
.settlement-type-btn {
  flex: 1; height: 64rpx; line-height: 64rpx; border-radius: 999rpx;
  background: #fff; color: #6b6653; font-size: 24rpx; border: 1rpx solid #dfe4e1;
}
.settlement-type-btn.active { background: #1e3a2f; color: #f3eddd; border-color: #1e3a2f; font-weight: 600; }
.settlement-visible-row { display: flex; align-items: center; justify-content: space-between; margin: 8rpx 0 4rpx; }
.settlement-form-actions { display: flex; gap: 16rpx; margin-top: 18rpx; }
.settlement-form-actions .address-action-btn { flex: 1; }

/* ===== 合并 / 拆包后的包裹列表（2026-11-07）===== */
.ship-tag { margin-left: 10rpx; font-size: 20rpx; color: #2b5040; }
.ship-pkg-row { display: flex; align-items: center; justify-content: space-between; padding: 14rpx 0; border-bottom: 1rpx dashed #f0f2f0; }
.ship-pkg-main { flex: 1; }
.ship-pkg-label { display: block; font-size: 22rpx; color: #909399; }
.ship-pkg-right { display: flex; align-items: center; gap: 14rpx; }
.ship-pkg-fee { font-size: 24rpx; color: #2b5040; font-weight: 700; }
.ship-share-row { display: flex; align-items: center; justify-content: space-between; padding-top: 16rpx; font-size: 22rpx; color: #909399; }
.ship-share-value { color: #b06a1f; font-weight: 700; }

/* 存根块下面的改地址入口（2026-11-10）：小字靠右，不抢主流程 */
.addr-link-row { display: flex; justify-content: flex-end; margin: -8rpx 0 12rpx; }
.addr-link { font-size: 23rpx; color: #2b5040; }
.dog-switch-link {
  margin-left: 16rpx;
  color: #2b5040;
  font-size: 24rpx;
  font-weight: 600;
}

.admin-danger-card {
  margin: 16rpx 24rpx 8rpx;
}

.admin-cancel-btn {
  width: 100%;
  height: 84rpx;
  line-height: 84rpx;
  border-radius: 16rpx;
  background: #fdf2f2;
  color: #c93a32;
  border: 1rpx solid #f5c2c0;
  font-size: 28rpx;
  font-weight: 600;
}

.refund-processing-notice {
  padding: 20rpx 24rpx;
  border-radius: 16rpx;
  background: #fef8ec;
  border: 1rpx solid #f3d59b;
  color: #9a5b13;
  font-size: 25rpx;
  text-align: center;
}

.cancel-lock-notice {
  padding: 18rpx 22rpx;
  border-radius: 14rpx;
  background: #f5f6f2;
  color: #7c7a70;
  font-size: 23rpx;
  line-height: 1.5;
}

.hero-status-line {
  display: flex;
  align-items: center;
  gap: 12rpx;
}

.hero-self-use-badge {
  padding: 2rpx 14rpx;
  border-radius: 999rpx;
  font-size: 20rpx;
  font-weight: 700;
  color: #0f766e;
  background: #ccfbf1;
}

.self-use-shipping-note {
  color: #0f766e;
  font-weight: 600;
}

.aftersale-resolve-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 12rpx;
  margin-top: 16rpx;
}

.aftersale-action-btn {
  flex: 1;
  min-width: 180rpx;
  height: 68rpx;
  line-height: 68rpx;
  padding: 0 20rpx;
  border-radius: 999rpx;
  font-size: 24rpx;
  font-weight: 600;
  background: #ffffff;
  color: #374151;
  border: 2rpx solid #d1d5db;
}

.aftersale-action-btn--primary {
  background: #1e3a2f;
  border-color: #1e3a2f;
  color: #ffffff;
}

.aftersale-action-btn--danger {
  background: #dc2626;
  border-color: #dc2626;
  color: #ffffff;
}

.usage-item-title-wrap {
  display: flex;
  align-items: center;
  gap: 8rpx;
  flex-wrap: wrap;
}

.usage-discount-tag {
  font-size: 19rpx;
  color: #b45309;
  background: #fef3c7;
  padding: 2rpx 8rpx;
  border-radius: 999rpx;
}

.usage-problem-tag {
  font-size: 19rpx;
  color: #b91c1c;
  background: #fee2e2;
  padding: 2rpx 8rpx;
  border-radius: 999rpx;
  margin-left: 6rpx;
}

.usage-remade-tag {
  font-size: 19rpx;
  color: #4b5563;
  background: #e5e7eb;
  padding: 2rpx 8rpx;
  border-radius: 999rpx;
  margin-left: 6rpx;
}

.staff-af-items {
  display: flex;
  flex-direction: column;
  gap: 12rpx;
}

.staff-af-item {
  display: flex;
  align-items: center;
  gap: 14rpx;
  padding: 14rpx 16rpx;
  border-radius: 12rpx;
  border: 2rpx solid #e5e7eb;
  background: #f9fafb;
}

.staff-af-item.is-selected {
  border-color: #2d6a4f;
  background: #eef6f1;
}

.staff-af-item.is-disabled {
  opacity: 0.55;
}

.staff-af-check {
  width: 34rpx;
  height: 34rpx;
  border-radius: 50%;
  border: 2rpx solid #2d6a4f;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 20rpx;
  color: #2d6a4f;
  font-weight: 700;
  flex-shrink: 0;
}

.staff-af-info {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 4rpx;
}

.staff-af-name {
  font-size: 25rpx;
  font-weight: 600;
  color: #1f2937;
}

.staff-af-meta {
  font-size: 21rpx;
  color: #6b7280;
}
</style>
