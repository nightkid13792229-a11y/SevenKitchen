<template>
  <view class="checkout-page">
    <!-- 付款前过敏复核提示条（有过敏冲突时展示，不遮挡页面） -->
    <view v-if="checkoutAllergyWarning" class="section checkout-allergy-banner">
      <view class="checkout-allergy-head">
        <text class="checkout-allergy-badge">!</text>
        <text class="checkout-allergy-title">过敏原提醒</text>
      </view>
      <text class="checkout-allergy-body">{{ checkoutAllergyWarning.summaryText }}</text>
    </view>

    <!-- 管理员内部自用单开关（仅 ADMIN 且非试吃装现货、未建单前可见） -->
    <view v-if="showSelfUseToggle" class="section self-use-toggle-section">
      <view class="self-use-toggle-row">
        <view class="self-use-toggle-copy">
          <view class="self-use-toggle-heading">
            <text class="self-use-pill">自用</text>
            <text class="self-use-toggle-title">内部自用单</text>
          </view>
          <text class="self-use-toggle-desc">0元免付免邮 · 急冻后自动完成</text>
        </view>
        <switch
          :checked="isSelfUseOrder"
          color="#0f766e"
          @change="onSelfUseToggleChange"
        />
      </view>
    </view>

    <!-- 1. 收货地址 / 内部自用免邮条 -->
    <view v-if="activeSelfUse" class="section self-use-address-banner">
      <text class="self-use-pill">内部自用</text>
      <text class="self-use-address-text">内部自用免邮寄，无需填写收货地址</text>
    </view>

    <view v-else class="section address-section">
      <!-- 有地址 -->
      <view
        v-if="selectedAddress"
        class="address-card"
        @tap="openAddressSelector"
      >
        <view class="address-pin">
          <text class="address-pin-text">收</text>
        </view>
        <view class="address-info">
          <view class="address-header">
            <text class="recipient">{{ selectedAddress.recipientName }}</text>
            <text class="recipient-phone">{{
              formatPhoneDisplay(selectedAddress.phone)
            }}</text>
            <text v-if="selectedAddress.isDefault" class="default-badge"
              >默认</text
            >
          </view>
          <text class="detail"
            >{{ selectedAddress.regionText }}
            {{ selectedAddress.detailAddress }}</text
          >
        </view>
        <text class="arrow">›</text>
      </view>

      <!-- 无地址：整卡与按钮统一落点直达新增 -->
      <view v-else class="no-address-card" @tap="goToAddAddress">
        <view class="no-address-left">
          <view class="address-pin address-pin--empty">
            <text class="address-pin-text address-pin-text--empty">+</text>
          </view>
          <view class="no-address-copy">
            <text class="empty-title">请添加收货地址</text>
            <text class="empty-sub">添加后即可下单</text>
          </view>
        </view>
        <button class="btn-add-address" @tap.stop="goToAddAddress">
          去添加
        </button>
      </view>

      <view class="address-accent-bar" />
    </view>

    <!-- 2. 冷链履约时间：试吃装（2步冷链轴） / 鲜食（快捷3天胶囊 + 3步冷链轴） -->
    <view v-if="isStockOrder" class="section schedule-section">
      <view class="section-head">
        <text class="title-text">发货时间</text>
        <text class="schedule-badge">冷链合箱</text>
      </view>

      <view class="timeline-card timeline-card--stock">
        <view class="timeline-stock-col">
          <text class="timeline-dot timeline-dot--solid">1</text>
          <view class="timeline-stock-copy">
            <text class="timeline-step-label">预计发出</text>
            <text class="timeline-step-value">{{ stockShippingEtaText }}</text>
          </view>
        </view>
        <view class="timeline-stock-divider" />
        <view class="timeline-stock-col">
          <text class="timeline-dot timeline-dot--gold">2</text>
          <view class="timeline-stock-copy">
            <text class="timeline-step-label">预计送达</text>
            <text class="timeline-step-value">{{
              stockDeliveryDateRange || '顺丰 1-2 日达'
            }}</text>
          </view>
        </view>
      </view>
    </view>

    <view v-else class="section schedule-section">
      <view class="section-head">
        <text class="title-text">预约制作日期</text>
        <text class="schedule-rule">6:00前可约当天，次日急冻发出</text>
      </view>

      <!-- 跨过 6:00 截单自动顺延提醒 -->
      <view v-if="cutoffShiftedNotice" class="inline-alert">
        <text class="inline-alert-badge">!</text>
        <text class="inline-alert-text">{{ cutoffShiftedNotice }}</text>
      </view>

      <!-- 快捷 3 天胶囊 + 原生日期选择器（点一次直出系统日历） -->
      <view class="quick-date-grid">
        <view
          v-for="item in quickProductionDates"
          :key="item.value"
          class="quick-date-pill"
          :class="{ 'is-active': selectedProductionDate === item.value }"
          @tap="selectQuickProductionDate(item.value)"
        >
          <text class="quick-date-md">{{ item.label }}</text>
          <text class="quick-date-tag">{{ item.tag }}</text>
        </view>

        <picker
          class="quick-date-picker"
          mode="date"
          :value="selectedProductionDate"
          :start="currentMinProductionDate()"
          @change="onProductionDateChange"
          @tap="syncProductionDateFloor"
        >
          <view
            class="quick-date-pill quick-date-pill--more"
            :class="{ 'is-active': isCustomPickedProductionDate }"
          >
            <text class="quick-date-md">{{
              isCustomPickedProductionDate
                ? formatDisplayDate(selectedProductionDate)
                : '更多日期'
            }}</text>
            <text class="quick-date-tag">{{
              isCustomPickedProductionDate ? '已选 ▾' : '日历 ▾'
            }}</text>
          </view>
        </picker>
      </view>

      <!-- 自用单提示 / 3步可视化冷链时间轴 -->
      <view v-if="activeSelfUse" class="self-use-schedule-note">
        <text class="self-use-schedule-dot">✓</text>
        <text class="self-use-schedule-text">
          {{ formatDisplayDate(selectedProductionDate) }} 制作完工进入急冻后，订单将自动完成
        </text>
      </view>

      <view v-else class="timeline-card">
        <view class="timeline-line" />
        <view class="timeline-step">
          <text class="timeline-dot timeline-dot--solid">1</text>
          <text class="timeline-step-label">当日现做</text>
          <text class="timeline-step-value">{{
            formatDisplayDate(selectedProductionDate)
          }}</text>
        </view>
        <view class="timeline-step">
          <text class="timeline-dot timeline-dot--gold">2</text>
          <text class="timeline-step-label">急冻24h发出</text>
          <text class="timeline-step-value">{{
            formatDisplayDate(calculatedShippingDate)
          }}</text>
        </view>
        <view class="timeline-step">
          <text class="timeline-dot timeline-dot--outline">3</text>
          <text class="timeline-step-label">预计送达</text>
          <text class="timeline-step-value">{{
            estimatedDeliveryDateRange
          }}</text>
        </view>
      </view>
    </view>

    <!-- 3. 鲜食清单（单卡整合：商品头 + 爱犬单行摘要 + 份量3指标 + 分装/多食谱 + 制作提示 + 折叠纯备注） -->
    <view class="section items-section">
      <view class="section-head">
        <text class="title-text">鲜食清单</text>

        <!-- 试吃装：直接就地增减套数 -->
        <view
          v-if="isStockOrder && canEditStockSetsInPlace"
          class="sets-stepper"
        >
          <text class="sets-stepper-label">套数</text>
          <view class="stepper-box">
            <view
              class="stepper-btn"
              :class="{
                'is-disabled': orderConfig.sets <= 1 || repricing || submitting,
              }"
              @tap="changeStockSets(-1)"
              >−</view
            >
            <text class="stepper-val">{{ orderConfig.sets }}</text>
            <view
              class="stepper-btn"
              :class="{
                'is-disabled':
                  orderConfig.sets >= stockMaxSets || repricing || submitting,
              }"
              @tap="changeStockSets(1)"
              >+</view
            >
          </view>
        </view>

        <!-- 鲜食单/多食谱：当前页弹半屏抽屉就地修改份量/分装 -->
        <view
          v-else-if="canEditFreshConfigInPlace"
          class="edit-config-trigger"
          :class="{ 'is-disabled': repricing || submitting }"
          @tap="openConfigEditor"
        >
          <text class="edit-config-trigger-text">{{
            isMultiFreshOrder ? '调整份量 ›' : '修改份量/分装 ›'
          }}</text>
        </view>
      </view>

      <!-- 商品主头 -->
      <view class="recipe-head">
        <image
          v-if="orderConfig.recipeCoverImage"
          :src="orderConfig.recipeCoverImage"
          class="recipe-cover-small"
          mode="aspectFill"
        />
        <view v-else class="recipe-cover-placeholder">
          <text>{{ orderConfig.recipeName?.charAt(0) || '鲜' }}</text>
        </view>
        <view class="recipe-head-meta">
          <text class="recipe-name">{{ orderConfig.recipeName }}</text>
          <text v-if="orderConfig.lifeStageLabel" class="recipe-version">{{
            orderConfig.lifeStageLabel
          }}</text>
        </view>
      </view>

      <!-- 爱犬单行摘要（试吃装不绑定狗狗，整块隐藏） -->
      <view v-if="!isStockOrder" class="dog-summary-bar">
        <view class="dog-summary-left">
          <text class="dog-summary-badge">犬</text>
          <text class="dog-summary-main">{{ dogSummaryPrimaryText }}</text>
        </view>
        <text class="dog-summary-right">{{ dogSummaryIntakeText }}</text>
      </view>

      <!-- 份量 3 指标 -->
      <view class="metrics-strip">
        <view v-if="isStockOrder" class="metric-cell">
          <text class="metric-label">购买数量</text>
          <text class="metric-value">{{ orderConfig.sets }}套</text>
        </view>
        <view v-else class="metric-cell">
          <text class="metric-label">预计可喂</text>
          <text class="metric-value metric-value--primary"
            >{{ orderConfig.estimatedFeedDays }}天</text
          >
        </view>

        <view class="metric-divider" />

        <view class="metric-cell">
          <text class="metric-label">总分装</text>
          <text class="metric-value">{{ orderConfig.totalPackages }}袋</text>
        </view>

        <view class="metric-divider" />

        <view class="metric-cell">
          <text class="metric-label">总净重</text>
          <text class="metric-value">{{ orderConfig.totalGrams }}g</text>
        </view>
      </view>

      <!-- 多食谱合并预定明细 -->
      <view
        v-if="
          isMultiFreshOrder &&
          orderConfig.multiItems &&
          orderConfig.multiItems.length > 0
        "
        class="multi-items-list"
      >
        <view
          v-for="mItem in orderConfig.multiItems"
          :key="mItem.recipeId"
          class="multi-item-row"
        >
          <view class="multi-item-info">
            <view class="multi-item-name-line">
              <text class="multi-item-name">{{ mItem.recipeName }}</text>
              <text v-if="mItem.discountTag" class="multi-item-tag">
                已享{{ mItem.discountTag }}
              </text>
            </view>
            <text class="multi-item-spec">{{
              formatMultiItemSpecText(mItem)
            }}</text>
          </view>
          <text
            v-if="mItem.itemDisplayTotal !== undefined || mItem.itemSubtotal !== undefined"
            class="multi-item-price"
          >
            ¥{{ Number(mItem.itemDisplayTotal ?? mItem.itemSubtotal ?? 0).toFixed(2) }}
          </text>
        </view>
      </view>

      <!-- 单食谱 / 试吃装分装规格 -->
      <view
        v-if="!isMultiFreshOrder && orderConfig.packagePlan.length"
        class="package-spec-wrap"
      >
        <text class="package-spec-label">分装规格</text>
        <view class="package-spec-pills">
          <text
            v-for="(row, index) in orderConfig.packagePlan"
            :key="`${row.packageSpecG}-${row.packageCount}-${index}`"
            class="package-spec-pill"
            >{{ row.packageSpecG }}g × {{ row.packageCount }}袋</text
          >
        </view>
      </view>

      <!-- 制作与补剂说明（试吃装隐藏；单列紧凑两行，告别窄竖条） -->
      <view v-if="!isStockOrder" class="prep-summary-box">
        <view class="prep-summary-row">
          <text class="prep-tag prep-tag--gold">烹饪</text>
          <text class="prep-text">{{
            orderConfig.cookingMethod === 'RAW'
              ? '生鲜急冻 · 收货后请蒸/炖煮熟食用'
              : '预加热'
          }}</text>
        </view>
        <view class="prep-summary-row">
          <text class="prep-tag prep-tag--green">补剂</text>
          <text class="prep-text">已配齐配方全部补剂</text>
        </view>
        <view class="prep-summary-row">
          <text class="prep-tag prep-tag--green">包装</text>
          <text class="prep-text">按口味封袋分装</text>
        </view>
      </view>

      <!-- 折叠式订单备注（纯输入框，无快捷标签、无内部话术） -->
      <view class="order-note-block">
        <view class="order-note-header" @tap="toggleOrderNote">
          <text class="order-note-title">订单备注</text>
          <view class="order-note-preview-wrap">
            <text
              class="order-note-preview"
              :class="{ 'has-value': customerNote.trim().length > 0 }"
              >{{
                customerNote.trim() || '选填，如配送或分装要求'
              }}</text
            >
            <text class="order-note-arrow">{{
              noteExpanded ? '▴' : '›'
            }}</text>
          </view>
        </view>

        <view v-if="noteExpanded" class="order-note-editor">
          <textarea
            v-model="customerNote"
            class="order-note-input"
            maxlength="200"
            auto-height
            placeholder="选填，如配送或分装要求"
          />
          <text class="order-note-count">{{ customerNote.length }}/200</text>
        </view>
      </view>
    </view>

    <!-- 4. 费用明细与安心保障 -->
    <view class="section price-section">
      <view class="section-head">
        <text class="title-text">费用明细</text>
        <text v-if="activeSelfUse" class="self-use-pill">内部自用</text>
      </view>

      <!-- 报价自动刷新且金额变化时的内联说明 -->
      <view v-if="priceRefreshNotice" class="inline-alert">
        <text class="inline-alert-badge">!</text>
        <text class="inline-alert-text">{{ priceRefreshNotice }}</text>
      </view>

      <view class="bill-rows">
        <view class="bill-row">
          <text class="bill-label">{{
            isStockOrder ? '试吃装金额' : '鲜食原价'
          }}</text>
          <text class="bill-value"
            >¥{{ displayOriginalAmount.toFixed(2) }}</text
          >
        </view>

        <view
          v-if="!activeSelfUse && !isStockOrder && directBuyPrice.discountAmount > 0"
          class="bill-row"
        >
          <text class="bill-label">周期阶梯优惠</text>
          <text class="bill-value bill-value--discount"
            >-¥{{ directBuyPrice.discountAmount.toFixed(2) }}</text
          >
        </view>

        <view class="bill-row">
          <text class="bill-label">{{ isStockOrder ? '配送方式' : '顺丰冷链' }}</text>
          <text class="bill-value bill-value--primary">{{
            activeSelfUse ? '免邮寄' : isStockOrder ? '顺丰冷链包邮' : '包邮 ¥0.00'
          }}</text>
        </view>

        <view v-if="activeSelfUse && totalAmount > 0" class="bill-row">
          <text class="bill-label bill-label--self-use">自用核销</text>
          <text class="bill-value bill-value--self-use"
            >-¥{{ totalAmount.toFixed(2) }}</text
          >
        </view>
      </view>

      <view class="bill-total-row">
        <view class="bill-total-left">
          <text class="price-label">应付总额</text>
          <text v-if="!activeSelfUse" class="bill-unit-hint"
            >（{{ bottomPricePerPackageText }}）</text
          >
        </view>
        <view class="price-value-wrap">
          <text
            v-if="activeSelfUse && totalAmount > 0"
            class="price-ref-strike"
          >
            ¥{{ totalAmount.toFixed(2) }}
          </text>
          <text class="price-value-large"
            >¥{{ displayTotalAmount.toFixed(2) }}</text
          >
        </view>
      </view>

      <!-- 品质保障 + 1行精简取消规则 -->
      <view class="checkout-assurance">
        <text class="checkout-assurance-icon">✓</text>
        <text class="checkout-assurance-text">
          <template v-if="isStockOrder">
            破损/变质免寄回，全额退款或联系客服补发
          </template>
          <template v-else>
            破损/变质免寄回，全额退款或免费重做
          </template>
        </text>
      </view>

      <view class="checkout-cancel-policy">
        <text class="checkout-cancel-policy-text">
          <text class="checkout-cancel-policy-title">取消规则：</text>
          <template v-if="isStockOrder">
            发货准备前可自助取消并全额退款，进入备货后请联系客服。
          </template>
          <template v-else>
            进入采购前随时全额退；预约当天开始采购后不可取消。
          </template>
        </text>
      </view>
    </view>

    <!-- 5. 底部操作栏 -->
    <view class="bottom-bar">
      <CustomerServiceInlineButton
        class="customer-service-bottom-action"
        bar-icon
        source-type="PRODUCT"
        :product-id="orderConfig.recipeId"
        :product-name="orderConfig.recipeName"
        :image-url="orderConfig.recipeCoverImage"
        :title="`【鲜食结算咨询】${orderConfig.recipeName || '鲜食'}${bottomPriceTitle ? `（${bottomPriceTitle}）` : ''}`"
        path="/pages/checkout/index"
      />
      <view class="bottom-price">
        <view class="bottom-total-row">
          <text class="bottom-total">{{ bottomPriceTitle }}</text>
          <text v-if="activeSelfUse" class="self-use-pill self-use-pill--sm"
            >自用</text
          >
        </view>
        <view class="bottom-estimate">
          <text v-if="!activeSelfUse" class="bottom-price-per-package">{{
            bottomPricePerPackageText
          }}</text>
          <text class="bottom-shipping-note">{{
            activeSelfUse ? '内部自用免邮寄' : '顺丰冷链包邮'
          }}</text>
        </view>
      </view>
      <button
        class="btn-submit-order"
        :disabled="submitting || repricing"
        :class="{
          'is-self-use': activeSelfUse,
          'is-need-address': needsAddressGuide,
          'is-disabled': submitting || repricing || !pricingSnapshotId,
        }"
        @tap="submitOrder()"
      >
        {{ submitButtonLabel }}
      </button>
    </view>

    <!-- 地址选择器弹窗 -->
    <view
      v-if="showAddressSelector"
      class="sheet-overlay"
      @tap="closeAddressSelector"
    >
      <view class="sheet-panel" @tap.stop>
        <view class="selector-header">
          <view class="selector-title-wrap">
            <text class="selector-title">选择收货地址</text>
            <text class="selector-subtitle">请核对收件人电话与门牌号</text>
          </view>
          <text class="selector-close" @tap="closeAddressSelector">×</text>
        </view>
        <scroll-view class="address-list" scroll-y>
          <view class="address-list-inner">
            <view
              v-for="addr in addressList"
              :key="addr.id"
              class="address-list-item"
              :class="{ selected: selectedAddress?.id === addr.id }"
              @tap="selectAddress(addr)"
            >
              <view
                class="selector-radio"
                :class="{ checked: selectedAddress?.id === addr.id }"
              >
                <text
                  v-if="selectedAddress?.id === addr.id"
                  class="selector-radio-tick"
                  >✓</text
                >
              </view>
              <view class="list-address-info">
                <view class="list-address-header">
                  <text class="list-recipient">{{ addr.recipientName }}</text>
                  <text class="list-phone">{{
                    formatPhoneDisplay(addr.phone)
                  }}</text>
                  <text v-if="addr.isDefault" class="default-badge">默认</text>
                </view>
                <text class="list-detail"
                  >{{ addr.regionText }} {{ addr.detailAddress }}</text
                >
              </view>
              <text
                class="list-edit-btn"
                @tap.stop="goToEditAddress(addr.id)"
              >
                编辑
              </text>
            </view>
          </view>
        </scroll-view>
        <view class="selector-footer">
          <button class="btn-manage-address" @tap="goToAddressList">
            管理地址
          </button>
          <button
            class="btn-add-address-sheet"
            @tap="goToAddAddressFromSheet"
          >
            新增收货地址
          </button>
        </view>
      </view>
    </view>

    <!-- 就地修改份量 / 分装半屏抽屉（单食谱 / 多食谱） -->
    <view
      v-if="showConfigEditor"
      class="sheet-overlay"
      @tap="closeConfigEditor"
    >
      <view class="sheet-panel config-sheet" @tap.stop>
        <view class="selector-header">
          <view class="selector-title-wrap">
            <text class="selector-title">{{
              isMultiFreshOrder ? '调整各食谱份量' : '修改份量与分装'
            }}</text>
            <text v-if="orderConfig.dogName" class="selector-subtitle">{{
              isMultiFreshOrder
                ? `${orderConfig.dogName} · 每道独立满 ${MIN_ORDER_WEIGHT_G}g 起做`
                : `${orderConfig.dogName} · 推荐每日 ${Math.round(orderConfig.dailyIntakeG)}g（${orderConfig.mealsPerDay}餐/天）`
            }}</text>
          </view>
          <text class="selector-close" @tap="closeConfigEditor">×</text>
        </view>

        <!-- 多食谱逐道调整天数 -->
        <scroll-view
          v-if="isMultiFreshOrder"
          class="config-sheet-body"
          scroll-y
        >
          <view class="config-sheet-inner">
            <view
              v-for="(row, rowIdx) in multiDraftRows"
              :key="row.recipeId"
              class="multi-draft-card"
            >
              <view class="multi-draft-head">
                <text class="multi-draft-name">{{ row.recipeName }}</text>
                <view class="multi-draft-head-right">
                  <text class="multi-draft-spec">{{
                    formatMultiItemSpecText(row)
                  }}</text>
                  <text
                    v-if="multiDraftRows.length > 1"
                    class="multi-draft-remove"
                    @tap="removeMultiDraftRow(rowIdx)"
                  >移除</text>
                </view>
              </view>
              <view class="multi-draft-days">
                <view
                  v-for="dayOpt in ORDER_CYCLE_OPTIONS"
                  :key="dayOpt"
                  class="multi-day-chip"
                  :class="{ 'is-active': row.cycleDays === dayOpt }"
                  @tap="selectMultiDraftDays(rowIdx, dayOpt)"
                >
                  <text class="multi-day-chip-text">{{ dayOpt }}天装</text>
                </view>
              </view>
            </view>

            <text v-if="configEditorError" class="config-editor-error">{{
              configEditorError
            }}</text>
          </view>
        </scroll-view>

        <!-- 单食谱切换 7/15/30 天 或 自定义分装 -->
        <scroll-view v-else class="config-sheet-body" scroll-y>
          <view class="config-sheet-inner">
            <view class="tier-grid">
              <view
                v-for="tier in singleDraftTiers"
                :key="tier.days"
                class="tier-card"
                :class="{
                  'is-active':
                    singleDraftMode === 'tier' &&
                    singleDraftCycleDays === tier.days,
                  'is-disabled': !tier.minOrderMet,
                }"
                @tap="selectSingleDraftTier(tier)"
              >
                <text
                  v-if="tier.badge && tier.minOrderMet"
                  class="tier-badge"
                  >{{ tier.badge }}</text
                >
                <text class="tier-days">{{ tier.days }}天装</text>
                <text class="tier-spec"
                  >{{ tier.packageSpecG }}g × {{ tier.packageCount }}袋</text
                >
                <text v-if="!tier.minOrderMet" class="tier-unavail"
                  >未满1000g</text
                >
                <text v-else class="tier-grams">{{ tier.totalGrams }}g</text>
              </view>
            </view>

            <view
              class="custom-spec-panel"
              :class="{ 'is-active': singleDraftMode === 'custom' }"
            >
              <view class="custom-spec-head">
                <text class="custom-spec-title">自定义分装</text>
                <text
                  class="custom-spec-switch"
                  @tap="enableSingleDraftCustom"
                  >{{
                    singleDraftMode === 'custom' ? '✓ 已启用' : '点此启用'
                  }}</text
                >
              </view>

              <view class="custom-rows">
                <view
                  v-for="(row, rowIdx) in customDraftRows"
                  :key="rowIdx"
                  class="custom-row"
                >
                  <view class="custom-input-box">
                    <input
                      class="custom-input"
                      type="number"
                      :value="row.specText"
                      @focus="enableSingleDraftCustom"
                      @input="onCustomDraftInput(rowIdx, 'specText', $event)"
                    />
                    <text class="custom-unit">g/袋</text>
                  </view>
                  <text class="custom-times">×</text>
                  <view class="custom-input-box">
                    <input
                      class="custom-input"
                      type="number"
                      :value="row.countText"
                      @focus="enableSingleDraftCustom"
                      @input="onCustomDraftInput(rowIdx, 'countText', $event)"
                    />
                    <text class="custom-unit">袋</text>
                  </view>
                  <text
                    v-if="customDraftRows.length > 1"
                    class="custom-del"
                    @tap="removeCustomDraftRow(rowIdx)"
                    >删</text
                  >
                </view>
              </view>

              <view class="custom-spec-foot">
                <text
                  class="custom-total-hint"
                  :class="{ 'is-error': !customDraftMinOrderMet }"
                  >{{ customDraftSummaryText }}</text
                >
                <text class="custom-add-link" @tap="addCustomDraftRow"
                  >+ 增加规格</text
                >
              </view>
            </view>

            <text v-if="configEditorError" class="config-editor-error">{{
              configEditorError
            }}</text>
          </view>
        </scroll-view>

        <view class="config-sheet-footer">
          <button
            class="btn-confirm-config"
            :disabled="repricing"
            @tap="confirmConfigEditor"
          >
            {{ repricing ? '正在核算价格...' : '确认修改并重算价格' }}
          </button>
        </view>
      </view>
    </view>
  </view>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted } from 'vue';
import { onShow } from '@dcloudio/uni-app';
import { request } from '../../utils/api';
import {
  createWechatPayment,
  prefetchFreshShippingTemplate,
  recordShippingNotificationSubscription,
  requestFreshShippingSubscription,
} from '../../api/orders';
import { requestWechatOrderPayment } from '../../utils/wechat-payment';
import { trackTelemetryEvent } from '../../utils/telemetry';
import {
  quoteMultiRecipeFreshFood,
  quoteTastingPack,
  type MultiRecipeQuoteItemInput,
} from '../../api/tastingPack';
import { removeFreshCartItems } from '../../utils/fresh-cart';
import { ensurePhoneBound, getStoredUser } from '../../utils/account';
import CustomerServiceInlineButton from '../../components/CustomerServiceInlineButton.vue';
import { trackFunnelEvent } from '../../utils/funnel';
import {
  addDaysToDateText,
  earliestCustomerProductionDate,
  shanghaiTodayText,
} from '../../utils/date';
import {
  MIN_ORDER_WEIGHT_G,
  MIN_PACKAGE_SPEC_G,
  ORDER_CYCLE_OPTIONS,
  buildDefaultPackagePlan,
  estimateFeedDays,
  getPackagePlanTotal,
  isMinimumOrderMet,
} from '../../utils/order-package-plan';
import {
  formatAddressRegionText,
  formatPhoneDisplay,
  sortAddressesDefaultFirst,
} from '../../utils/address-smart-parse';
import { dogApi } from '../../api/dogs';
import {
  buildAllergyAlertMessage,
  confirmAllergyModal,
  matchRecipeAllergens,
  normalizeDogAllergenProfile,
  type CheckoutAllergyWarningPayload,
} from '../../utils/dog-allergy-match';

interface PackagePlanItem {
  packageSpecG: number;
  packageCount: number;
}

interface Address {
  id: string;
  recipientName: string;
  phone: string;
  regionText: string;
  detailAddress: string;
  isDefault?: boolean;
}

interface MultiFreshItemDisplay {
  recipeId: string;
  recipeName: string;
  quantityG: number;
  packageCount: number;
  packageSpecG: number;
  dailyIntakeG?: number;
  discountTag?: string;
}

interface OrderConfig {
  dogId?: string;
  dogName: string;
  breedName?: string;
  weightKg?: number;
  mealsPerDay: number;
  dailyIntakeG: number;
  perMealG: number;
  totalPackages: number;
  cycleDays: number;
  totalGrams: number;
  estimatedFeedDays: string;
  packagePlan: PackagePlanItem[];
  cookingMethod: 'RAW' | 'COOKED';
  recipeId?: string;
  recipeName: string;
  recipeCoverImage?: string;
  lifeStage?: string;
  lifeStageLabel?: string;
  /** 订单种类：鲜食（默认）或试吃装 */
  orderKind?: 'FRESH_FOOD' | 'TASTING_PACK';
  /** 试吃装买了几个套装 */
  sets?: number;
  /** 试吃装面客编号（刷新报价要用） */
  tastingPackCode?: string;
  /** 试吃装服务端返回的预计发货日（YYYY-MM-DD） */
  estimatedShippingDate?: string;
  isShipsToday?: boolean;
  /** 是否为多食谱合并预定鲜食单（mode=multiFreshBuy） */
  isMultiFresh?: boolean;
  multiItems?: MultiFreshItemDisplay[];
  multiQuoteItems?: MultiRecipeQuoteItemInput[];
  /** 是否撤回了体重计划覆盖 */
  useBaselineEnergy?: boolean;
  /** 复购撤回上次时的原单 ID */
  repurchaseOrderId?: string;
}

interface CustomDraftRow {
  specText: string;
  countText: string;
}

interface MultiDraftRow {
  recipeId: string;
  recipeName: string;
  dailyIntakeG: number;
  packageSpecG: number;
  cycleDays: number;
  packageCount: number;
  quantityG: number;
  packagePlan: PackagePlanItem[];
  isCustomPlan: boolean;
}

const selectedAddress = ref<Address | null>(null);
const pricingSnapshotId = ref<string | null>(null);
const checkoutAllergyWarning = ref<CheckoutAllergyWarningPayload | null>(null);
let fallbackAllergyPromise: Promise<void> | null = null;
const orderConfig = ref<OrderConfig>({
  dogId: '',
  dogName: '',
  breedName: '',
  weightKg: undefined,
  mealsPerDay: 2,
  dailyIntakeG: 0,
  perMealG: 0,
  totalPackages: 0,
  cycleDays: 0,
  totalGrams: 0,
  estimatedFeedDays: '-',
  packagePlan: [],
  cookingMethod: 'RAW',
  recipeId: '',
  recipeName: '',
  recipeCoverImage: '',
  orderKind: 'FRESH_FOOD',
  sets: 0,
  tastingPackCode: '',
});

const directBuyPrice = ref({
  amountProduct: 0,
  originalAmountProduct: 0,
  amountShipping: 0,
  amountTotal: 0,
  originalAmountTotal: 0,
  discountRate: 1,
  discountAmount: 0,
});

// ========== 地址选择器 & 备注 & 状态提示 ==========
const showAddressSelector = ref(false);
const addressList = ref<Address[]>([]);
const customerNote = ref('');
const noteExpanded = ref(false);
const cutoffShiftedNotice = ref('');
const priceRefreshNotice = ref('');

const pendingCreatedOrderId = ref('');
const pendingOrderConfirmed = ref(false);
const pendingOrderIsSelfUse = ref(false);
const isAdminUser = ref(getStoredUser()?.role === 'ADMIN');
const isSelfUseOrder = ref(false);

// ========== 就地修改份量 / 分装 / 套数 ==========
const repricing = ref(false);
const stockMaxSets = ref(10);
const stockPerSetPacks = ref(0);
const stockPerSetGrams = ref(0);
const stockPackSpecG = ref(100);

const showConfigEditor = ref(false);
const configEditorError = ref('');
const singleDraftMode = ref<'tier' | 'custom'>('tier');
const singleDraftCycleDays = ref<number>(15);
const customDraftRows = ref<CustomDraftRow[]>([]);
const multiDraftRows = ref<MultiDraftRow[]>([]);

// ========== 制作日期相关 ==========
const submitting = ref(false);
const pendingShippingSubscribeChoice = ref<'ACCEPTED' | 'REJECTED' | null>(null);
const minProductionDateFloor = ref(currentMinProductionDate());

// 顾客最早只能约到这里：
// 每天早上 6 点前下单可约当天，6 点起最早次日制作（管理员代下单不受限）。
// 必须每次现算，不能放进 computed —— computed 没有响应式依赖时会把 6 点前的
// 结果缓存一整天，页面跨过 6 点后仍会允许选“今天”。
function currentMinProductionDate(): string {
  return earliestCustomerProductionDate();
}

const selectedProductionDate = ref(currentMinProductionDate());

/** 页面可能跨过 6 点：把已经不合法的“今天”拉回当前最早可选日 */
function syncProductionDateFloor(): boolean {
  const min = currentMinProductionDate();
  minProductionDateFloor.value = min;
  if (!selectedProductionDate.value || selectedProductionDate.value < min) {
    selectedProductionDate.value = min;
    return true;
  }
  return false;
}

const quickProductionDates = computed(() => {
  const min = minProductionDateFloor.value;
  const today = shanghaiTodayText();
  const offsets = [0, 1, 2];

  return offsets.map((offset) => {
    const value = addDaysToDateText(min, offset);
    let tag = '';
    if (offset === 0) {
      tag = value === today ? '今日可约' : '最早可约';
    } else if (value === addDaysToDateText(today, 1)) {
      tag = '明天';
    } else if (value === addDaysToDateText(today, 2)) {
      tag = '后天';
    } else if (value === addDaysToDateText(today, 3)) {
      tag = '大后天';
    } else {
      tag = formatWeekdayLabel(value);
    }
    return {
      value,
      label: formatDisplayDate(value),
      tag,
    };
  });
});

const isCustomPickedProductionDate = computed(() => {
  if (!selectedProductionDate.value) return false;
  return !quickProductionDates.value.some(
    (item) => item.value === selectedProductionDate.value,
  );
});

const calculatedShippingDate = computed(() =>
  selectedProductionDate.value
    ? addDaysToDateText(selectedProductionDate.value, 1)
    : '',
);

const estimatedDeliveryDateRange = computed(() => {
  if (!calculatedShippingDate.value) return '';
  const start = addDaysToDateText(calculatedShippingDate.value, 1);
  const end = addDaysToDateText(calculatedShippingDate.value, 2);
  return formatDisplayDateRange(start, end);
});

const stockDeliveryDateRange = computed(() => {
  const shipDate = orderConfig.value.estimatedShippingDate;
  if (!shipDate || !/^\d{4}-\d{2}-\d{2}/.test(shipDate)) return '';
  const cleanShip = shipDate.slice(0, 10);
  const start = addDaysToDateText(cleanShip, 1);
  const end = addDaysToDateText(cleanShip, 2);
  return formatDisplayDateRange(start, end);
});

// ========== 计算属性 ==========
const totalAmount = computed(() => directBuyPrice.value.amountTotal);

const isStockOrder = computed(
  () => orderConfig.value.orderKind === 'TASTING_PACK',
);

const isMultiFreshOrder = computed(
  () => Boolean(orderConfig.value.isMultiFresh),
);

const showSelfUseToggle = computed(
  () =>
    isAdminUser.value &&
    !isStockOrder.value &&
    !pendingCreatedOrderId.value,
);

const activeSelfUse = computed(
  () => showSelfUseToggle.value && isSelfUseOrder.value,
);

const displayTotalAmount = computed(() =>
  activeSelfUse.value ? 0 : totalAmount.value,
);

const displayOriginalAmount = computed(() => {
  if (!isStockOrder.value && directBuyPrice.value.discountAmount > 0) {
    return Math.max(
      directBuyPrice.value.originalAmountTotal,
      directBuyPrice.value.amountTotal + directBuyPrice.value.discountAmount,
    );
  }
  return directBuyPrice.value.amountTotal;
});

const averagePricePerPackage = computed(() => {
  if (orderConfig.value.totalPackages <= 0) return 0;
  return totalAmount.value / orderConfig.value.totalPackages;
});

const isSinglePackageSpec = computed(
  () => orderConfig.value.packagePlan.length === 1,
);

const bottomPriceTitle = computed(
  () => `¥${displayTotalAmount.value.toFixed(2)}`,
);

const bottomPricePerPackageText = computed(() => {
  if (isMultiFreshOrder.value && orderConfig.value.totalPackages > 0) {
    return `均价 ¥${averagePricePerPackage.value.toFixed(2)}/袋`;
  }

  if (
    orderConfig.value.totalPackages <= 0 ||
    orderConfig.value.packagePlan.length === 0
  ) {
    return '等待分装信息';
  }

  if (isSinglePackageSpec.value) {
    return `¥${averagePricePerPackage.value.toFixed(2)}/袋`;
  }

  return `均价 ¥${averagePricePerPackage.value.toFixed(2)}/袋`;
});

const stockShippingEtaText = computed(() => {
  const dateStr = orderConfig.value.estimatedShippingDate;
  if (!dateStr) return '预计尽快发出';
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(dateStr);
  if (!match) return `${dateStr}`;
  const m = Number(match[2]);
  const d = Number(match[3]);
  return orderConfig.value.isShipsToday
    ? `${m}月${d}日（今日）`
    : `${m}月${d}日`;
});

const dogSummaryPrimaryText = computed(() => {
  const parts = [orderConfig.value.dogName || '爱犬'];
  if (orderConfig.value.breedName) parts.push(orderConfig.value.breedName);
  if (orderConfig.value.weightKg) parts.push(`${orderConfig.value.weightKg}kg`);
  return parts.join(' · ');
});

const dogSummaryIntakeText = computed(() => {
  const meals = orderConfig.value.mealsPerDay || 2;
  if (isMultiFreshOrder.value || !orderConfig.value.dailyIntakeG) {
    return `每日${meals}餐`;
  }
  return `${meals}餐/天 · ${Math.round(orderConfig.value.dailyIntakeG)}g/天`;
});

const canEditStockSetsInPlace = computed(
  () =>
    isStockOrder.value &&
    Boolean(orderConfig.value.tastingPackCode) &&
    !pendingCreatedOrderId.value,
);

const canEditFreshConfigInPlace = computed(() => {
  if (isStockOrder.value || pendingCreatedOrderId.value) return false;
  if (isMultiFreshOrder.value) {
    return Boolean(
      orderConfig.value.dogId &&
      orderConfig.value.multiItems &&
      orderConfig.value.multiItems.length > 0,
    );
  }
  return Boolean(
    orderConfig.value.dogId &&
    orderConfig.value.recipeId &&
    orderConfig.value.dailyIntakeG > 0,
  );
});

const needsAddressGuide = computed(
  () => !activeSelfUse.value && !selectedAddress.value,
);

const canSubmitOrder = computed(() => {
  if (!pricingSnapshotId.value) return false;
  if (!activeSelfUse.value && !selectedAddress.value) return false;
  if (isStockOrder.value) return true;
  return !!selectedProductionDate.value;
});

const submitButtonLabel = computed(() => {
  if (repricing.value) return '核算价格中...';
  if (submitting.value) {
    return activeSelfUse.value ? '提交中...' : '提交支付中...';
  }
  if (activeSelfUse.value) return '确认自用单（免付）';
  if (needsAddressGuide.value) return '先填写收货地址';
  return '提交订单并支付';
});

// 单食谱就地修改抽屉：三档周期计算
const singleDraftTiers = computed(() => {
  const daily = orderConfig.value.dailyIntakeG;
  const meals = orderConfig.value.mealsPerDay || 2;
  return ORDER_CYCLE_OPTIONS.map((days) => {
    const plan = buildDefaultPackagePlan({
      dailyIntakeG: daily,
      mealsPerDay: meals,
      days,
    });
    const totals = getPackagePlanTotal(plan);
    const badge = days === 15 ? '人气' : days === 30 ? '划算' : '';
    return {
      days,
      badge,
      packageSpecG: plan[0]?.packageSpecG || MIN_PACKAGE_SPEC_G,
      packageCount: totals.totalPackages,
      totalGrams: totals.totalGrams,
      minOrderMet: isMinimumOrderMet(totals.totalGrams),
      plan,
    };
  });
});

const parsedCustomDraftPlan = computed<PackagePlanItem[]>(() => {
  return customDraftRows.value.reduce<PackagePlanItem[]>((acc, row) => {
    const spec = Math.floor(Number(row.specText));
    const count = Math.floor(Number(row.countText));
    if (Number.isFinite(spec) && spec > 0 && Number.isFinite(count) && count > 0) {
      acc.push({ packageSpecG: spec, packageCount: count });
    }
    return acc;
  }, []);
});

const customDraftTotals = computed(() =>
  getPackagePlanTotal(parsedCustomDraftPlan.value),
);

const customDraftMinOrderMet = computed(() => {
  const rowsValid = customDraftRows.value.every((row) => {
    const spec = Math.floor(Number(row.specText));
    const count = Math.floor(Number(row.countText));
    return spec >= MIN_PACKAGE_SPEC_G && count >= 1;
  });
  return rowsValid && isMinimumOrderMet(customDraftTotals.value.totalGrams);
});

const customDraftSummaryText = computed(() => {
  const grams = customDraftTotals.value.totalGrams;
  if (!customDraftMinOrderMet.value) {
    return `满 ${MIN_ORDER_WEIGHT_G}g 起订，单袋不低于 ${MIN_PACKAGE_SPEC_G}g`;
  }
  const feedDays = estimateFeedDays(grams, orderConfig.value.dailyIntakeG);
  return `合计 ${grams}g（约可喂 ${feedDays} 天）`;
});

function onSelfUseToggleChange(event: any) {
  isSelfUseOrder.value = Boolean(event?.detail?.value);
}

function toggleOrderNote() {
  noteExpanded.value = !noteExpanded.value;
}

// ========== 工具函数 ==========
function formatDisplayDate(dateStr: string): string {
  if (!dateStr) return '请选择日期';

  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr);
  if (match) {
    return `${Number(match[2])}月${Number(match[3])}日`;
  }

  const date = new Date(dateStr);
  const month = date.getMonth() + 1;
  const day = date.getDate();
  return `${month}月${day}日`;
}

function formatDisplayDateRange(startStr: string, endStr: string): string {
  const startMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(startStr);
  const endMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(endStr);
  if (startMatch && endMatch) {
    const startMonth = Number(startMatch[2]);
    const startDay = Number(startMatch[3]);
    const endMonth = Number(endMatch[2]);
    const endDay = Number(endMatch[3]);
    if (startMonth === endMonth) {
      return `${startMonth}月${startDay}日-${endDay}日`;
    }
    return `${startMonth}月${startDay}日-${endMonth}月${endDay}日`;
  }
  return `${formatDisplayDate(startStr)}-${formatDisplayDate(endStr)}`;
}

function formatWeekdayLabel(dateStr: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr);
  if (!match) return '';
  const dt = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  const labels = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
  return labels[dt.getUTCDay()] || '';
}

function normalizeText(value: unknown): string {
  if (typeof value === 'string') return value.trim();
  if (value === null || value === undefined) return '';
  return String(value).trim();
}

function decodeURLText(value: unknown): string {
  const text = normalizeText(value);
  if (!text) return '';
  try {
    return decodeURIComponent(text);
  } catch (error) {
    return text;
  }
}

function readTextValue(primary: unknown, fallback: unknown = ''): string {
  const primaryText = normalizeText(primary);
  if (primaryText) return primaryText;
  return decodeURLText(fallback);
}

function readNumberValue(primary: unknown, fallback: unknown = 0): number {
  const primaryNumber = Number(primary);
  if (Number.isFinite(primaryNumber)) return primaryNumber;
  const fallbackNumber = Number(fallback);
  return Number.isFinite(fallbackNumber) ? fallbackNumber : 0;
}

function readPositiveNumber(primary: unknown, fallback: unknown = 0): number {
  const primaryNumber = Number(primary);
  if (Number.isFinite(primaryNumber) && primaryNumber > 0) return primaryNumber;
  const fallbackNumber = Number(fallback);
  return Number.isFinite(fallbackNumber) && fallbackNumber > 0 ? fallbackNumber : 0;
}

function readPositiveInteger(primary: unknown, fallback: unknown = 0): number {
  const primaryNumber = Math.floor(Number(primary));
  if (Number.isFinite(primaryNumber) && primaryNumber > 0) return primaryNumber;
  const fallbackNumber = Math.floor(Number(fallback));
  return Number.isFinite(fallbackNumber) && fallbackNumber > 0 ? fallbackNumber : 0;
}

function normalizePackagePlanRows(rows: unknown): PackagePlanItem[] {
  if (!Array.isArray(rows)) return [];
  return rows.reduce<PackagePlanItem[]>((plan, row: any) => {
    const packageSpecG = readPositiveInteger(row?.packageSpecG);
    const packageCount = readPositiveInteger(row?.packageCount);
    if (packageSpecG > 0 && packageCount > 0) {
      plan.push({ packageSpecG, packageCount });
    }
    return plan;
  }, []);
}

function resolvePackagePlan(
  storedConfig: Record<string, any>,
  options: Record<string, any>,
  dailyIntakeG: number,
  mealsPerDay: number,
  cycleDays: number,
  totalPackages: number,
  perMealG: number,
): PackagePlanItem[] {
  const storedPlan = normalizePackagePlanRows(storedConfig.packagePlan);
  if (storedPlan.length > 0) return storedPlan;

  const storedRowPackageSpecG = readPositiveInteger(storedConfig.packageSpecG);
  const storedRowPackageCount = readPositiveInteger(storedConfig.packageCount);
  if (storedRowPackageSpecG > 0 && storedRowPackageCount > 0) {
    return [{ packageSpecG: storedRowPackageSpecG, packageCount: storedRowPackageCount }];
  }

  const optionPlan = normalizePackagePlanRows(options.packagePlan);
  if (optionPlan.length > 0) return optionPlan;

  const optionRowPackageSpecG = readPositiveInteger(options.packageSpecG);
  const optionRowPackageCount = readPositiveInteger(
    options.packageCount || options.totalPackages,
  );
  if (optionRowPackageSpecG > 0 && optionRowPackageCount > 0) {
    return [{ packageSpecG: optionRowPackageSpecG, packageCount: optionRowPackageCount }];
  }

  if (dailyIntakeG > 0 && mealsPerDay > 0) {
    return buildDefaultPackagePlan({ dailyIntakeG, mealsPerDay, days: cycleDays });
  }

  if (perMealG > 0 && totalPackages > 0) {
    return [{ packageSpecG: perMealG, packageCount: totalPackages }];
  }

  return [];
}

function buildDirectBuyPrice(
  storedConfig: Record<string, any>,
  options: Record<string, any>,
) {
  const amountProduct = Math.max(
    0,
    readNumberValue(storedConfig.amountProduct, readNumberValue(options.amountProduct, 0)),
  );
  const amountShipping = Math.max(
    0,
    readNumberValue(storedConfig.amountShipping, readNumberValue(options.amountShipping, 0)),
  );
  const amountTotalFallback = amountProduct + amountShipping;
  const amountTotal = Math.max(
    0,
    readNumberValue(
      storedConfig.amountTotal,
      readNumberValue(options.amountTotal, amountTotalFallback),
    ),
  );
  const originalAmountProduct = Math.max(
    amountProduct,
    readNumberValue(
      storedConfig.originalAmountProduct,
      readNumberValue(options.originalAmountProduct, amountProduct),
    ),
  );
  const originalAmountTotal = Math.max(
    amountTotal > 0 ? amountTotal : amountTotalFallback,
    readNumberValue(
      storedConfig.originalAmountTotal,
      readNumberValue(
        options.originalAmountTotal,
        amountTotal > 0 ? amountTotal : amountTotalFallback,
      ),
    ),
  );
  const discountRate =
    readPositiveNumber(storedConfig.discountRate, readPositiveNumber(options.discountRate, 1)) || 1;
  const discountAmount = Math.max(
    0,
    readNumberValue(storedConfig.discountAmount, readNumberValue(options.discountAmount, 0)),
  );

  return {
    amountProduct,
    originalAmountProduct,
    amountShipping,
    amountTotal: amountTotal > 0 ? amountTotal : amountTotalFallback,
    originalAmountTotal,
    discountRate,
    discountAmount,
  };
}

function buildDirectBuyOrderConfig(
  storedConfig: Record<string, any>,
  options: Record<string, any>,
): OrderConfig {
  const orderKind =
    storedConfig.orderKind === 'TASTING_PACK' ? 'TASTING_PACK' : 'FRESH_FOOD';
  const dogId = readTextValue(storedConfig.dogId, options.dogId);
  const dogName = readTextValue(storedConfig.dogName, options.dogName);
  const breedName = readTextValue(storedConfig.breedName, options.breedName);
  const weightKg = readPositiveNumber(storedConfig.weightKg, options.weightKg);
  const mealsPerDay =
    readPositiveInteger(storedConfig.mealsPerDay, options.mealsPerDay || 2) || 2;
  const optionDailyIntakeG = readPositiveNumber(
    options.dailyIntakeG,
    readPositiveNumber(options.perMealG, 0) * mealsPerDay,
  );
  const dailyIntakeG = readPositiveNumber(storedConfig.dailyIntakeG, optionDailyIntakeG);
  const perMealG = readPositiveNumber(
    storedConfig.perMealG,
    readPositiveNumber(
      options.perMealG,
      dailyIntakeG > 0 && mealsPerDay > 0 ? dailyIntakeG / mealsPerDay : 0,
    ),
  );
  const cycleDays = readPositiveInteger(storedConfig.cycleDays, options.cycleDays);
  const packagePlan = resolvePackagePlan(
    storedConfig,
    options,
    dailyIntakeG || optionDailyIntakeG,
    mealsPerDay,
    cycleDays,
    readPositiveInteger(storedConfig.totalPackages, options.totalPackages),
    perMealG || readPositiveInteger(options.perMealG),
  );
  const packagePlanTotal = getPackagePlanTotal(packagePlan);
  const totalPackages =
    readPositiveInteger(storedConfig.totalPackages, options.totalPackages) ||
    packagePlanTotal.totalPackages;
  const totalGrams = readPositiveNumber(
    storedConfig.totalGrams,
    readPositiveNumber(options.totalGrams, packagePlanTotal.totalGrams),
  );
  const estimatedFeedDays = readTextValue(
    storedConfig.estimatedFeedDays,
    options.estimatedFeedDays ||
      estimateFeedDays(totalGrams, dailyIntakeG || optionDailyIntakeG),
  );
  const recipeId = readTextValue(storedConfig.recipeId, options.recipeId);
  const recipeName = readTextValue(storedConfig.recipeName, options.recipeName);
  const recipeCoverImage = readTextValue(
    storedConfig.recipeCoverImage,
    options.recipeCoverImage,
  );

  return {
    dogId,
    dogName,
    breedName,
    weightKg: Number.isFinite(weightKg) ? weightKg : undefined,
    mealsPerDay,
    dailyIntakeG: dailyIntakeG || optionDailyIntakeG || 0,
    perMealG,
    totalPackages,
    cycleDays,
    totalGrams,
    estimatedFeedDays:
      estimatedFeedDays ||
      estimateFeedDays(totalGrams, dailyIntakeG || optionDailyIntakeG),
    packagePlan,
    cookingMethod: (readTextValue(
      storedConfig.cookingMethod,
      options.cookingMethod,
    ) || 'RAW') as 'RAW' | 'COOKED',
    recipeId,
    recipeName,
    recipeCoverImage,
    orderKind,
    sets: readPositiveInteger(storedConfig.sets, options.sets) || 0,
    tastingPackCode: readTextValue(
      storedConfig.tastingPackCode,
      options.tastingPackCode,
    ),
    estimatedShippingDate: readTextValue(
      storedConfig.estimatedShippingDate,
      options.estimatedShippingDate,
    ),
    isShipsToday: Boolean(storedConfig.isShipsToday),
    isMultiFresh:
      Boolean(storedConfig.isMultiFresh) || options.mode === 'multiFreshBuy',
    multiItems: Array.isArray(storedConfig.multiItems)
      ? storedConfig.multiItems
      : [],
    multiQuoteItems: Array.isArray(storedConfig.multiQuoteItems)
      ? storedConfig.multiQuoteItems
      : [],
    useBaselineEnergy: Boolean(storedConfig.useBaselineEnergy),
    repurchaseOrderId:
      readTextValue(storedConfig.repurchaseOrderId) || undefined,
  };
}

// ========== 地址选择器相关 ==========
async function openAddressSelector() {
  if (!selectedAddress.value) {
    goToAddAddress();
    return;
  }

  try {
    const res = await request({
      url: '/addresses',
      method: 'GET',
    });

    if (res.code === 0 && res.data && res.data.length > 0) {
      addressList.value = sortAddressesDefaultFirst(res.data).map((addr: any) => ({
        id: addr.id,
        recipientName: addr.recipientName,
        phone: addr.phone,
        regionText: formatRegionText(addr.region),
        detailAddress: addr.detailAddress || addr.detail || '',
        isDefault: addr.isDefault,
      }));
      showAddressSelector.value = true;
    }
  } catch (error) {
    console.error('Load address list error:', error);
  }
}

function closeAddressSelector() {
  showAddressSelector.value = false;
}

function selectAddress(addr: Address) {
  selectedAddress.value = addr;
  showAddressSelector.value = false;
  uni.showToast({
    title: '已切换地址',
    icon: 'success',
  });
}

// ========== 制作日期选择 ==========
function selectQuickProductionDate(dateText: string) {
  const min = currentMinProductionDate();
  minProductionDateFloor.value = min;
  selectedProductionDate.value = dateText >= min ? dateText : min;
  cutoffShiftedNotice.value = '';
}

function onProductionDateChange(e: any) {
  const picked = String(e?.detail?.value || '');
  const min = currentMinProductionDate();
  minProductionDateFloor.value = min;
  selectedProductionDate.value = picked && picked >= min ? picked : min;
  cutoffShiftedNotice.value = '';
}

// ========== 就地修改份量 / 分装 / 套数 ==========
function openConfigEditor() {
  if (!canEditFreshConfigInPlace.value || repricing.value || submitting.value) return;
  configEditorError.value = '';

  if (isMultiFreshOrder.value) {
    const meals = orderConfig.value.mealsPerDay || 2;
    const quoteMap = new Map<string, MultiRecipeQuoteItemInput>();
    (orderConfig.value.multiQuoteItems || []).forEach((q) => {
      quoteMap.set(q.recipeId, q);
    });

    multiDraftRows.value = (orderConfig.value.multiItems || []).map((item) => {
      const q = quoteMap.get(item.recipeId);
      const rawPlan: PackagePlanItem[] =
        Array.isArray(q?.packagePlan) && q!.packagePlan!.length > 0
          ? q!.packagePlan!.map((p) => ({
              packageSpecG: Math.max(MIN_PACKAGE_SPEC_G, Number(p.packageSpecG) || 100),
              packageCount: Math.max(1, Number(p.packageCount) || 1),
            }))
          : Array.isArray((item as any).packagePlan) &&
              (item as any).packagePlan.length > 0
            ? (item as any).packagePlan.map((p: any) => ({
                packageSpecG: Math.max(MIN_PACKAGE_SPEC_G, Number(p.packageSpecG) || 100),
                packageCount: Math.max(1, Number(p.packageCount) || 1),
              }))
            : [
                {
                  packageSpecG: Math.max(MIN_PACKAGE_SPEC_G, item.packageSpecG || 100),
                  packageCount: Math.max(1, item.packageCount || 10),
                },
              ];
      const isExplicitCustom =
        rawPlan.length > 1 || (q !== undefined && (q.cycleDays === null || q.cycleDays === undefined));
      const rawDays = isExplicitCustom
        ? 0
        : q?.cycleDays ||
          Math.max(1, Math.round(item.packageCount / Math.max(1, meals)));
      const matchedDays =
        !isExplicitCustom &&
        (ORDER_CYCLE_OPTIONS as readonly number[]).includes(rawDays)
          ? rawDays
          : 0;
      const specG = rawPlan[0]!.packageSpecG;
      const count =
        matchedDays > 0
          ? meals * matchedDays
          : rawPlan.reduce((s, p) => s + p.packageCount, 0);
      const qty =
        matchedDays > 0
          ? specG * count
          : rawPlan.reduce((s, p) => s + p.packageSpecG * p.packageCount, 0);
      return {
        recipeId: item.recipeId,
        recipeName: item.recipeName,
        dailyIntakeG: item.dailyIntakeG || specG * meals,
        packageSpecG: specG,
        cycleDays: matchedDays,
        packageCount: count,
        quantityG: qty,
        packagePlan:
          matchedDays > 0
            ? [{ packageSpecG: specG, packageCount: count }]
            : rawPlan,
        isCustomPlan: matchedDays === 0,
      };
    });
  } else {
    const isStandardTier =
      (ORDER_CYCLE_OPTIONS as readonly number[]).includes(
        orderConfig.value.cycleDays,
      ) && orderConfig.value.packagePlan.length === 1;
    singleDraftMode.value = isStandardTier ? 'tier' : 'custom';
    singleDraftCycleDays.value = isStandardTier
      ? orderConfig.value.cycleDays
      : 15;
    customDraftRows.value =
      orderConfig.value.packagePlan.length > 0
        ? orderConfig.value.packagePlan.map((row) => ({
            specText: String(row.packageSpecG),
            countText: String(row.packageCount),
          }))
        : [
            {
              specText: String(
                Math.max(
                  MIN_PACKAGE_SPEC_G,
                  Math.round(orderConfig.value.perMealG || 100),
                ),
              ),
              countText: String(
                Math.max(1, orderConfig.value.totalPackages || 14),
              ),
            },
          ];
  }

  showConfigEditor.value = true;
}

function closeConfigEditor() {
  if (repricing.value) return;
  showConfigEditor.value = false;
  configEditorError.value = '';
}

function selectSingleDraftTier(tier: {
  days: number;
  minOrderMet: boolean;
}) {
  if (!tier.minOrderMet) {
    configEditorError.value = `该周期未满 ${MIN_ORDER_WEIGHT_G}g，请选择更长周期或自定义分装`;
    return;
  }
  configEditorError.value = '';
  singleDraftMode.value = 'tier';
  singleDraftCycleDays.value = tier.days;
}

function enableSingleDraftCustom() {
  configEditorError.value = '';
  singleDraftMode.value = 'custom';
}

function onCustomDraftInput(
  rowIdx: number,
  field: 'specText' | 'countText',
  event: any,
) {
  singleDraftMode.value = 'custom';
  configEditorError.value = '';
  const value = String(event?.detail?.value ?? '').replace(/[^\d]/g, '');
  if (customDraftRows.value[rowIdx]) {
    customDraftRows.value[rowIdx][field] = value;
  }
}

function addCustomDraftRow() {
  singleDraftMode.value = 'custom';
  configEditorError.value = '';
  const baseSpec =
    customDraftRows.value[customDraftRows.value.length - 1]?.specText || '100';
  customDraftRows.value.push({ specText: baseSpec, countText: '1' });
}

function removeCustomDraftRow(rowIdx: number) {
  if (customDraftRows.value.length <= 1) return;
  configEditorError.value = '';
  customDraftRows.value.splice(rowIdx, 1);
}

function removeMultiDraftRow(rowIdx: number) {
  if (multiDraftRows.value.length <= 1) return;
  configEditorError.value = '';
  multiDraftRows.value.splice(rowIdx, 1);
}

function formatMultiItemSpecText(item: {
  packageSpecG: number;
  packageCount: number;
  quantityG: number;
  packagePlan?: PackagePlanItem[] | null;
}): string {
  if (Array.isArray(item.packagePlan) && item.packagePlan.length > 1) {
    return `${item.packagePlan
      .map((p) => `${p.packageSpecG}g×${p.packageCount}袋`)
      .join(' + ')}（${item.quantityG}g）`;
  }
  return `${item.packageSpecG}g × ${item.packageCount}袋（${item.quantityG}g）`;
}

function selectMultiDraftDays(rowIdx: number, days: number) {
  const row = multiDraftRows.value[rowIdx];
  if (!row) return;
  configEditorError.value = '';
  const meals = orderConfig.value.mealsPerDay || 2;
  const perMealSpec = Math.max(
    MIN_PACKAGE_SPEC_G,
    Math.round((row.dailyIntakeG || row.packageSpecG * meals) / meals),
  );
  row.isCustomPlan = false;
  row.cycleDays = days;
  row.packageSpecG = perMealSpec;
  row.packageCount = meals * days;
  row.quantityG = row.packageSpecG * row.packageCount;
  row.packagePlan = [
    { packageSpecG: row.packageSpecG, packageCount: row.packageCount },
  ];
}

async function confirmConfigEditor() {
  if (repricing.value) return;
  configEditorError.value = '';

  if (isMultiFreshOrder.value) {
    const underweightRow = multiDraftRows.value.find(
      (row) => !isMinimumOrderMet(row.quantityG),
    );
    if (underweightRow) {
      configEditorError.value = `「${underweightRow.recipeName}」当前 ${underweightRow.quantityG}g，每道食谱需独立满 ${MIN_ORDER_WEIGHT_G}g 起做`;
      return;
    }

    const nextQuoteItems: MultiRecipeQuoteItemInput[] = multiDraftRows.value.map(
      (row) => ({
        recipeId: row.recipeId,
        cycleDays: !row.isCustomPlan && row.cycleDays > 0 ? row.cycleDays : null,
        quantityG: row.quantityG,
        packageCount: row.packageCount,
        packageSpecG: row.packageSpecG,
        packagePlan:
          Array.isArray(row.packagePlan) && row.packagePlan.length > 0
            ? row.packagePlan.map((p) => ({
                packageSpecG: p.packageSpecG,
                packageCount: p.packageCount,
              }))
            : [
                {
                  packageSpecG: row.packageSpecG,
                  packageCount: row.packageCount,
                },
              ],
        useBaselineEnergy: Boolean(orderConfig.value.useBaselineEnergy),
      }),
    );

    repricing.value = true;
    try {
      uni.showLoading({ title: '重新核算...' });
      const res = await quoteMultiRecipeFreshFood({
        dogId: orderConfig.value.dogId || '',
        addressId: selectedAddress.value?.id,
        useBaselineEnergy: Boolean(orderConfig.value.useBaselineEnergy),
        repurchaseOrderId: orderConfig.value.repurchaseOrderId,
        items: nextQuoteItems,
      });
      if (res.code !== 0 || !res.data) {
        throw new Error(res.message || '价格核算失败');
      }
      if (res.data.parcelLimitExceeded) {
        throw new Error(
          `当前菜品共需 ${res.data.parcelCount} 个冷链箱，单笔最多支持 ${res.data.maxParcelCount || 6} 箱`,
        );
      }
      if (!res.data.snapshotId) {
        throw new Error('存在未满起订量或已下架食谱，请调整后再试');
      }

      const nextTotalPackages = res.data.items.reduce(
        (sum, item) => sum + item.packageCount,
        0,
      );
      const nextFeedDays = String(
        multiDraftRows.value.reduce((sum, row) => {
          if (row.cycleDays > 0) return sum + row.cycleDays;
          return (
            sum +
            Math.max(1, Math.round(row.quantityG / Math.max(1, row.dailyIntakeG)))
          );
        }, 0),
      );

      pricingSnapshotId.value = res.data.snapshotId;
      orderConfig.value.multiItems = res.data.items;
      orderConfig.value.multiQuoteItems = nextQuoteItems;
      if (res.data.items.length > 0) {
        const firstDish = res.data.items[0]!;
        orderConfig.value.recipeName =
          res.data.items.length > 1
            ? `${firstDish.recipeName} 等${res.data.items.length}道`
            : firstDish.recipeName;
      }
      orderConfig.value.totalGrams = res.data.totalNetFoodWeightG;
      orderConfig.value.totalPackages = nextTotalPackages;
      orderConfig.value.estimatedFeedDays = nextFeedDays;
      directBuyPrice.value = {
        amountProduct: res.data.amountProduct,
        originalAmountProduct:
          res.data.originalAmountProduct ??
          res.data.amountProduct + (res.data.totalDiscountAmount || 0),
        amountShipping: res.data.amountShipping,
        amountTotal: res.data.amountTotal,
        originalAmountTotal:
          res.data.originalAmountTotal ??
          res.data.amountTotal + (res.data.totalDiscountAmount || 0),
        discountRate: 1,
        discountAmount: res.data.totalDiscountAmount || 0,
      };
      priceRefreshNotice.value = '';
      // H-4 修复：多食谱就地删菜/改份量后，同步裁剪顶部过敏提示条（若含敏菜已全部移除则收起横幅）
      if (checkoutAllergyWarning.value && Array.isArray(res.data.items)) {
        const remainingNames = new Set(
          res.data.items.map((it: any) => String(it?.recipeName || '').trim()).filter(Boolean),
        );
        const keptItems = (checkoutAllergyWarning.value.items || []).filter((line) => {
          const match = /「([^」]+)」/.exec(line);
          return !match || remainingNames.has(match[1]);
        });
        if (keptItems.length === 0) {
          checkoutAllergyWarning.value = null;
        } else if (keptItems.length !== checkoutAllergyWarning.value.items.length) {
          const dogLabel = checkoutAllergyWarning.value.dogName
            ? `「${checkoutAllergyWarning.value.dogName}」`
            : '当前狗狗';
          checkoutAllergyWarning.value = {
            ...checkoutAllergyWarning.value,
            items: keptItems,
            summaryText: `本单部分食谱含有${dogLabel}过敏的食材：${keptItems.join('；')}。`,
          };
        }
      }
      syncStoredDirectBuyConfig();
      showConfigEditor.value = false;
      uni.showToast({ title: '份量与价格已更新', icon: 'success' });
    } catch (error: any) {
      configEditorError.value = error?.message || '价格核算失败，请稍后重试';
    } finally {
      repricing.value = false;
      uni.hideLoading();
    }
    return;
  }

  // 单食谱鲜食重算
  let nextPlan: PackagePlanItem[] = [];
  let nextCycleDays = 0;

  if (singleDraftMode.value === 'tier') {
    const matched = singleDraftTiers.value.find(
      (t) => t.days === singleDraftCycleDays.value,
    );
    if (!matched || !matched.minOrderMet) {
      configEditorError.value = `所选周期未满 ${MIN_ORDER_WEIGHT_G}g 起订`;
      return;
    }
    nextPlan = matched.plan;
    nextCycleDays = matched.days;
  } else {
    if (!customDraftMinOrderMet.value) {
      configEditorError.value = `鲜食满 ${MIN_ORDER_WEIGHT_G}g 起订，单袋不低于 ${MIN_PACKAGE_SPEC_G}g`;
      return;
    }
    nextPlan = parsedCustomDraftPlan.value;
    nextCycleDays = 0;
  }

  const nextTotals = getPackagePlanTotal(nextPlan);
  repricing.value = true;
  try {
    uni.showLoading({ title: '重新核算...' });
    const res = await request({
      url: '/orders/pricing/preview',
      method: 'POST',
      suppressErrorToast: true,
      data: {
        dogId: orderConfig.value.dogId,
        type: 'FRESH_FOOD',
        addressId: selectedAddress.value?.id,
        ...(orderConfig.value.useBaselineEnergy
          ? { useBaselineEnergy: true }
          : {}),
        ...(orderConfig.value.useBaselineEnergy &&
        orderConfig.value.repurchaseOrderId
          ? { repurchaseOrderId: orderConfig.value.repurchaseOrderId }
          : {}),
        items: [
          {
            recipeId: orderConfig.value.recipeId,
            quantityG: Math.round(nextTotals.totalGrams),
            packageCount: nextTotals.totalPackages,
            packageSpecG: getPrimaryPackageSpecG(nextPlan),
            packagePlan: nextPlan,
            cycleDays: nextCycleDays > 0 ? nextCycleDays : undefined,
            dailyIntakeG: orderConfig.value.dailyIntakeG,
            cookingMethod: orderConfig.value.cookingMethod || undefined,
            customRequirements: customerNote.value.trim() || undefined,
          },
        ],
      },
    });

    if (res.code !== 0 || !res.data?.snapshotId) {
      throw new Error(res.message || '价格核算失败');
    }

    pricingSnapshotId.value = res.data.snapshotId;
    orderConfig.value.cycleDays = nextCycleDays;
    orderConfig.value.packagePlan = nextPlan;
    orderConfig.value.totalPackages = nextTotals.totalPackages;
    orderConfig.value.totalGrams = nextTotals.totalGrams;
    orderConfig.value.estimatedFeedDays = estimateFeedDays(
      nextTotals.totalGrams,
      orderConfig.value.dailyIntakeG,
    );
    directBuyPrice.value = {
      amountProduct: res.data.amountProduct || 0,
      originalAmountProduct:
        res.data.originalAmountProduct ?? res.data.amountProduct ?? 0,
      amountShipping: res.data.amountShipping || 0,
      amountTotal: res.data.amountTotal || 0,
      originalAmountTotal:
        res.data.originalAmountTotal ?? res.data.amountTotal ?? 0,
      discountRate: res.data.discountRate ?? 1,
      discountAmount: res.data.discountAmount ?? 0,
    };
    priceRefreshNotice.value = '';
    syncStoredDirectBuyConfig();
    showConfigEditor.value = false;
    uni.showToast({ title: '份量与价格已更新', icon: 'success' });
  } catch (error: any) {
    configEditorError.value = error?.message || '价格核算失败，请稍后重试';
  } finally {
    repricing.value = false;
    uni.hideLoading();
  }
}

async function changeStockSets(delta: number) {
  if (!canEditStockSetsInPlace.value || repricing.value || submitting.value) return;
  const currentSets = orderConfig.value.sets || 1;
  const nextSets = currentSets + delta;
  if (nextSets < 1 || nextSets > stockMaxSets.value) return;

  const code = orderConfig.value.tastingPackCode;
  if (!code) return;

  repricing.value = true;
  try {
    uni.showLoading({ title: '更新套数...' });
    const res = await quoteTastingPack({
      idOrCode: code,
      sets: nextSets,
      addressId: selectedAddress.value?.id,
    });
    if (res.code !== 0 || !res.data?.snapshotId) {
      throw new Error(res.message || '库存不足或暂不可调');
    }

    if (res.data.maxSetsPerOrder > 0) {
      stockMaxSets.value = res.data.maxSetsPerOrder;
    }

    const perSetPacks =
      stockPerSetPacks.value ||
      Math.max(1, Math.round(orderConfig.value.totalPackages / currentSets));
    const perSetGrams =
      stockPerSetGrams.value ||
      Math.max(100, Math.round(orderConfig.value.totalGrams / currentSets));
    const packSpecG =
      stockPackSpecG.value ||
      orderConfig.value.packagePlan[0]?.packageSpecG ||
      Math.max(MIN_PACKAGE_SPEC_G, Math.round(perSetGrams / perSetPacks)) ||
      100;

    pricingSnapshotId.value = res.data.snapshotId;
    orderConfig.value.sets = res.data.sets;
    orderConfig.value.totalPackages = perSetPacks * res.data.sets;
    orderConfig.value.totalGrams = perSetGrams * res.data.sets;
    orderConfig.value.packagePlan = [
      { packageSpecG: packSpecG, packageCount: perSetPacks * res.data.sets },
    ];
    orderConfig.value.estimatedShippingDate = res.data.estimatedShippingDate;
    orderConfig.value.isShipsToday = res.data.isShipsToday;
    directBuyPrice.value = {
      amountProduct: res.data.amountProduct,
      originalAmountProduct: res.data.amountProduct,
      amountShipping: res.data.amountShipping,
      amountTotal: res.data.amountTotal,
      originalAmountTotal: res.data.amountTotal,
      discountRate: 1,
      discountAmount: 0,
    };
    priceRefreshNotice.value = '';
    syncStoredDirectBuyConfig();
  } catch (error: any) {
    uni.showToast({
      title: error?.message || '套数调整失败',
      icon: 'none',
    });
  } finally {
    repricing.value = false;
    uni.hideLoading();
  }
}

function syncStoredDirectBuyConfig() {
  const storedConfig = (uni.getStorageSync('direct_buy_order_config') ||
    {}) as Record<string, any>;
  const idMap = (storedConfig.cartRecipeIdByQuoteId || {}) as Record<
    string,
    string
  >;
  const nextCartRecipeIds =
    storedConfig.fromFreshCart && Array.isArray(orderConfig.value.multiItems)
      ? Array.from(
          new Set(
            orderConfig.value.multiItems
              .map((it) => idMap[it.recipeId] || it.recipeId)
              .filter(Boolean),
          ),
        )
      : storedConfig.cartRecipeIds;
  uni.setStorageSync('direct_buy_order_config', {
    ...storedConfig,
    ...(nextCartRecipeIds !== undefined
      ? { cartRecipeIds: nextCartRecipeIds }
      : {}),
    snapshotId: pricingSnapshotId.value,
    cycleDays: orderConfig.value.cycleDays || undefined,
    packagePlan: orderConfig.value.packagePlan,
    totalPackages: orderConfig.value.totalPackages,
    totalGrams: orderConfig.value.totalGrams,
    estimatedFeedDays: orderConfig.value.estimatedFeedDays,
    sets: orderConfig.value.sets,
    estimatedShippingDate: orderConfig.value.estimatedShippingDate,
    isShipsToday: orderConfig.value.isShipsToday,
    multiItems: orderConfig.value.multiItems,
    multiQuoteItems: orderConfig.value.multiQuoteItems,
    amountProduct: directBuyPrice.value.amountProduct,
    originalAmountProduct: directBuyPrice.value.originalAmountProduct,
    amountShipping: directBuyPrice.value.amountShipping,
    amountTotal: directBuyPrice.value.amountTotal,
    originalAmountTotal: directBuyPrice.value.originalAmountTotal,
    discountRate: directBuyPrice.value.discountRate,
    discountAmount: directBuyPrice.value.discountAmount,
    allergyWarning: checkoutAllergyWarning.value ?? undefined,
  });
}

// ========== 数据加载 ==========
let hasCheckoutInitialized = false;

onMounted(() => {
  const pages = getCurrentPages();
  const currentPage = pages[pages.length - 1] as any;
  const options = currentPage.options || {};

  loadDirectBuyItem(options);
  loadDefaultAddress();
  void prefetchFreshShippingTemplate();
  hasCheckoutInitialized = true;
  const min = currentMinProductionDate();
  minProductionDateFloor.value = min;
  selectedProductionDate.value = min;
});

onShow(async () => {
  isAdminUser.value = getStoredUser()?.role === 'ADMIN';
  if (!isAdminUser.value) {
    isSelfUseOrder.value = false;
  }
  const shifted = syncProductionDateFloor();
  if (shifted && !isStockOrder.value) {
    cutoffShiftedNotice.value = `已过 6:00 截单，制作日已顺延至 ${formatDisplayDate(selectedProductionDate.value)}，请确认后支付。`;
  }

  trackFunnelEvent({
    eventName: 'checkout_view',
    step: 'checkout',
    recipeId: orderConfig.value.recipeId,
    dogId: orderConfig.value.dogId,
  });

  if (hasCheckoutInitialized) {
    loadDefaultAddress();
    void prefetchFreshShippingTemplate({ onlyIfEmpty: true });
  }
});

let pendingSelectedAddressId = '';

onMounted(() => {
  const handleAddressSelected = (data: any) => {
    showAddressSelector.value = false;
    const nextId = typeof data === 'string' ? data : data?.addressId;
    if (nextId) {
      pendingSelectedAddressId = String(nextId);
    }
  };

  uni.$on('address-selected', handleAddressSelected);

  onUnmounted(() => {
    uni.$off('address-selected', handleAddressSelected);
  });
});

function loadDirectBuyItem(options: any) {
  const rawStoredConfig = (uni.getStorageSync('direct_buy_order_config') ||
    {}) as Record<string, any>;
  const optionSnapshotId = readTextValue(options.snapshotId);
  const storedSnapshotId = readTextValue(rawStoredConfig.snapshotId);
  const shouldUseStoredConfig = Boolean(
    storedSnapshotId &&
    (!optionSnapshotId || storedSnapshotId === optionSnapshotId),
  );
  const storedConfig = shouldUseStoredConfig ? rawStoredConfig : {};

  pricingSnapshotId.value = optionSnapshotId || storedSnapshotId || null;

  const storedWarning = storedConfig.allergyWarning as
    | CheckoutAllergyWarningPayload
    | undefined;
  // H-4 修复：只有本次跳转明确带了与缓存一致的 snapshotId 时才沿用前置页透传的过敏状态，
  // 防止旧订单遗留缓存跨单污染或错误跳过本单弹窗。
  const canTrustStoredWarning = Boolean(
    optionSnapshotId && storedSnapshotId && optionSnapshotId === storedSnapshotId,
  );
  const storedAllergyChecked = Boolean(
    canTrustStoredWarning && storedConfig.allergyChecked === true,
  );
  const storedSelectedAllergyDogId = canTrustStoredWarning
    ? String(storedConfig.selectedAllergyDogId || 'all')
    : 'all';
  checkoutAllergyWarning.value =
    canTrustStoredWarning && storedWarning && storedWarning.summaryText
      ? {
          dogName: storedWarning.dogName || '',
          summaryText: String(storedWarning.summaryText),
          items: Array.isArray(storedWarning.items) ? storedWarning.items : [],
          confirmed: Boolean(storedWarning.confirmed),
        }
      : null;

  directBuyPrice.value = buildDirectBuyPrice(storedConfig, options);
  orderConfig.value = buildDirectBuyOrderConfig(storedConfig, options);
  orderConfig.value.lifeStageLabel = readTextValue(
    storedConfig.lifeStageLabel,
    options.lifeStageLabel,
  );

  // 若非前置页透传过敏结果（例如旧入口直达结算页），补查一次狗狗过敏档案作为兜底（覆盖单品、多食谱与试吃装）。
  // 多狗家庭在试吃装详情页已针对选定狗狗完成核验（allergyChecked === true）时，不再回退扫描家里其他狗狗。
  if (!checkoutAllergyWarning.value && !storedAllergyChecked) {
    if (
      orderConfig.value.orderKind !== 'TASTING_PACK' &&
      orderConfig.value.dogId
    ) {
      const targetDishes: Array<{ recipeId: string; recipeName: string }> =
        Array.isArray(orderConfig.value.multiItems) &&
        orderConfig.value.multiItems.length > 0
          ? orderConfig.value.multiItems
              .map((it: any) => ({
                recipeId: String(it?.recipeId || '').trim(),
                recipeName: String(it?.recipeName || '本单食谱').trim(),
              }))
              .filter((it) => Boolean(it.recipeId))
          : orderConfig.value.recipeId
            ? [
                {
                  recipeId: orderConfig.value.recipeId,
                  recipeName: orderConfig.value.recipeName || '本单食谱',
                },
              ]
            : [];
      if (targetDishes.length > 0) {
        void checkFallbackAllergyWarning(
          orderConfig.value.dogId,
          targetDishes,
          orderConfig.value.dogName || '',
        );
      }
    } else if (
      orderConfig.value.orderKind === 'TASTING_PACK' &&
      orderConfig.value.tastingPackId
    ) {
      void checkFallbackTastingPackAllergyWarning(
        orderConfig.value.tastingPackId,
        storedSelectedAllergyDogId,
      );
    }
  }

  if (
    orderConfig.value.orderKind === 'TASTING_PACK' &&
    (orderConfig.value.sets || 0) > 0
  ) {
    const setsCount = orderConfig.value.sets || 1;
    stockPerSetPacks.value = Math.max(
      1,
      Math.round(orderConfig.value.totalPackages / setsCount),
    );
    stockPerSetGrams.value = Math.max(
      100,
      Math.round(orderConfig.value.totalGrams / setsCount),
    );
    stockPackSpecG.value =
      readPositiveInteger(storedConfig.packSpecG) ||
      orderConfig.value.packagePlan[0]?.packageSpecG ||
      Math.max(
        MIN_PACKAGE_SPEC_G,
        Math.round(stockPerSetGrams.value / stockPerSetPacks.value),
      ) ||
      100;
    const configuredMaxSets = readPositiveInteger(storedConfig.maxSetsPerOrder);
    stockMaxSets.value = Math.max(
      setsCount,
      configuredMaxSets > 0 ? configuredMaxSets : 10,
    );
  }
}

async function loadDefaultAddress() {
  try {
    const res = await request({
      url: '/addresses',
      method: 'GET',
    });

    if (res.code === 0 && Array.isArray(res.data)) {
      if (res.data.length === 0) {
        selectedAddress.value = null;
        return;
      }

      const fromSelection = Boolean(pendingSelectedAddressId);
      const preferredId =
        pendingSelectedAddressId || selectedAddress.value?.id || '';
      const matchedSelected = preferredId
        ? res.data.find((addr: any) => addr.id === preferredId)
        : null;
      if (fromSelection) {
        pendingSelectedAddressId = '';
      }
      const targetAddr =
        matchedSelected ||
        res.data.find((addr: any) => addr.isDefault) ||
        res.data[0];

      if (targetAddr) {
        selectedAddress.value = {
          id: targetAddr.id,
          recipientName: targetAddr.recipientName,
          phone: targetAddr.phone,
          regionText: formatRegionText(targetAddr.region),
          detailAddress: targetAddr.detailAddress || targetAddr.detail || '',
          isDefault: targetAddr.isDefault,
        };
        if (fromSelection && matchedSelected) {
          uni.showToast({
            title: '已选择地址',
            icon: 'success',
          });
        }
      }
    }
  } catch (error) {
    console.error('Load address error:', error);
  }
}

function formatRegionText(region: any): string {
  return formatAddressRegionText(region);
}

function getPrimaryPackageSpecG(plan: PackagePlanItem[]): number {
  const primaryRow = [...plan].sort(
    (left, right) =>
      right.packageCount - left.packageCount ||
      right.packageSpecG - left.packageSpecG,
  )[0];

  return primaryRow?.packageSpecG || orderConfig.value.perMealG || 1;
}

function buildPricingPreviewItemFromOrderConfig() {
  return {
    recipeId: orderConfig.value.recipeId,
    quantityG: Math.round(orderConfig.value.totalGrams),
    packageCount: orderConfig.value.totalPackages,
    packageSpecG: getPrimaryPackageSpecG(orderConfig.value.packagePlan),
    packagePlan: orderConfig.value.packagePlan,
    cycleDays: orderConfig.value.cycleDays > 0 ? orderConfig.value.cycleDays : undefined,
    dailyIntakeG: orderConfig.value.dailyIntakeG,
    cookingMethod: orderConfig.value.cookingMethod || undefined,
    customRequirements: customerNote.value.trim() || undefined,
  };
}

function isPricingSnapshotExpiredError(error: any): boolean {
  const message = normalizeText(error?.message || error);
  return (
    message.includes('Pricing snapshot has expired') ||
    message.includes('Pricing snapshot not found or expired') ||
    message.includes('价格快照已失效')
  );
}

async function refreshDirectBuyPricingSnapshot(): Promise<{
  success: boolean;
  priceChanged: boolean;
  previousAmount?: number;
  nextAmount?: number;
  etaChanged?: boolean;
  nextShippingDate?: string;
}> {
  if (isStockOrder.value) {
    const code = orderConfig.value.tastingPackCode;
    if (!code || (orderConfig.value.sets || 0) <= 0) {
      uni.showToast({ title: '价格已过期，请返回重新下单', icon: 'none' });
      return { success: false, priceChanged: false };
    }

    const previousAmount = directBuyPrice.value.amountTotal;
    const previousShippingDate = orderConfig.value.estimatedShippingDate;
    try {
      uni.showLoading({ title: '更新价格...' });
      const res = await quoteTastingPack({
        idOrCode: code,
        sets: orderConfig.value.sets || 1,
        addressId: selectedAddress.value?.id,
      });
      if (res.code !== 0 || !res.data?.snapshotId) {
        throw new Error(res.message || '价格刷新失败');
      }

      pricingSnapshotId.value = res.data.snapshotId;
      orderConfig.value.estimatedShippingDate = res.data.estimatedShippingDate;
      orderConfig.value.isShipsToday = res.data.isShipsToday;
      const etaChanged = Boolean(
        previousShippingDate &&
        res.data.estimatedShippingDate &&
        res.data.estimatedShippingDate !== previousShippingDate,
      );
      directBuyPrice.value = {
        amountProduct: res.data.amountProduct,
        originalAmountProduct: res.data.amountProduct,
        amountShipping: res.data.amountShipping,
        amountTotal: res.data.amountTotal,
        originalAmountTotal: res.data.amountTotal,
        discountRate: 1,
        discountAmount: 0,
      };

      syncStoredDirectBuyConfig();

      return {
        success: true,
        priceChanged: Math.abs(res.data.amountTotal - previousAmount) >= 0.01,
        previousAmount,
        nextAmount: res.data.amountTotal,
        etaChanged,
        nextShippingDate: res.data.estimatedShippingDate,
      };
    } catch (error: any) {
      console.error('Refresh tasting pack quote error:', error);
      uni.showToast({
        title: error?.message || '价格已过期，请返回重新下单',
        icon: 'none',
      });
      return { success: false, priceChanged: false };
    } finally {
      uni.hideLoading();
    }
  }

  if (isMultiFreshOrder.value) {
    const items = orderConfig.value.multiQuoteItems || [];
    if (!orderConfig.value.dogId || items.length === 0) {
      uni.showToast({ title: '价格已过期，请返回重新下单', icon: 'none' });
      return { success: false, priceChanged: false };
    }

    const previousAmount = directBuyPrice.value.amountTotal;
    try {
      uni.showLoading({ title: '更新价格...' });
      const res = await quoteMultiRecipeFreshFood({
        dogId: orderConfig.value.dogId,
        addressId: selectedAddress.value?.id,
        useBaselineEnergy: Boolean(orderConfig.value.useBaselineEnergy),
        repurchaseOrderId: orderConfig.value.repurchaseOrderId,
        items,
      });
      if (res.code !== 0 || !res.data?.snapshotId) {
        throw new Error(res.message || '价格刷新失败');
      }
      pricingSnapshotId.value = res.data.snapshotId;
      orderConfig.value.multiItems = res.data.items;
      directBuyPrice.value = {
        amountProduct: res.data.amountProduct,
        originalAmountProduct:
          res.data.amountProduct + (res.data.totalDiscountAmount || 0),
        amountShipping: res.data.amountShipping,
        amountTotal: res.data.amountTotal,
        originalAmountTotal:
          res.data.amountTotal + (res.data.totalDiscountAmount || 0),
        discountRate: 1,
        discountAmount: res.data.totalDiscountAmount || 0,
      };

      syncStoredDirectBuyConfig();

      return {
        success: true,
        priceChanged: Math.abs(res.data.amountTotal - previousAmount) >= 0.01,
        previousAmount,
        nextAmount: res.data.amountTotal,
      };
    } catch (error: any) {
      console.error('Refresh multi fresh quote error:', error);
      uni.showToast({
        title: error?.message || '价格已过期，请返回重新下单',
        icon: 'none',
      });
      return { success: false, priceChanged: false };
    } finally {
      uni.hideLoading();
    }
  }

  if (
    !orderConfig.value.dogId ||
    !orderConfig.value.recipeId ||
    orderConfig.value.packagePlan.length === 0
  ) {
    uni.showToast({
      title: '价格已过期，请返回重新下单',
      icon: 'none',
    });
    return { success: false, priceChanged: false };
  }

  const previousAmount = directBuyPrice.value.amountTotal;

  try {
    uni.showLoading({ title: '更新价格...' });
    const res = await request({
      url: '/orders/pricing/preview',
      method: 'POST',
      suppressErrorToast: true,
      data: {
        dogId: orderConfig.value.dogId,
        type: 'FRESH_FOOD',
        addressId: selectedAddress.value?.id,
        ...(orderConfig.value.useBaselineEnergy
          ? { useBaselineEnergy: true }
          : {}),
        ...(orderConfig.value.useBaselineEnergy &&
        orderConfig.value.repurchaseOrderId
          ? { repurchaseOrderId: orderConfig.value.repurchaseOrderId }
          : {}),
        items: [buildPricingPreviewItemFromOrderConfig()],
      },
    });

    if (res.code !== 0 || !res.data?.snapshotId) {
      throw new Error(res.message || '价格刷新失败');
    }

    const refreshedPrice = {
      amountProduct: res.data.amountProduct || 0,
      originalAmountProduct:
        res.data.originalAmountProduct ?? res.data.amountProduct ?? 0,
      amountShipping: res.data.amountShipping || 0,
      amountTotal: res.data.amountTotal || 0,
      originalAmountTotal:
        res.data.originalAmountTotal ?? res.data.amountTotal ?? 0,
      discountRate: res.data.discountRate ?? 1,
      discountAmount: res.data.discountAmount ?? 0,
    };

    pricingSnapshotId.value = res.data.snapshotId;
    directBuyPrice.value = refreshedPrice;
    syncStoredDirectBuyConfig();

    return {
      success: true,
      priceChanged:
        Math.abs(refreshedPrice.amountTotal - previousAmount) >= 0.01,
      previousAmount,
      nextAmount: refreshedPrice.amountTotal,
    };
  } catch (error) {
    console.error('Refresh pricing snapshot error:', error);
    uni.showToast({
      title: '价格已过期，请返回重新下单',
      icon: 'none',
    });
    return { success: false, priceChanged: false };
  } finally {
    uni.hideLoading();
  }
}

// ========== 订单提交 ==========
async function checkFallbackAllergyWarning(
  dogId: string,
  dishes: Array<{ recipeId: string; recipeName: string }>,
  dogName: string,
) {
  const task = (async () => {
    try {
      const [profileRes, ...recipeResponses] = await Promise.all([
        dogApi.allergenProfile(dogId),
        ...dishes.map((dish) =>
          request<any>({
            url: `/recipes/${encodeURIComponent(dish.recipeId)}`,
            method: 'GET',
            quiet: true,
            suppressErrorToast: true,
          }).catch(() => null),
        ),
      ]);
      const profile =
        profileRes?.code === 0
          ? normalizeDogAllergenProfile(profileRes.data)
          : null;
      if (!profile || !profile.hasAnyAllergen) return;

      const hitItems: string[] = [];
      let singleMatch: ReturnType<typeof matchRecipeAllergens> | null = null;
      dishes.forEach((dish, idx) => {
        const recipeRes = recipeResponses[idx];
        const rawItems = Array.isArray(recipeRes?.data?.items)
          ? recipeRes.data.items
          : [];
        const ingredientNames = rawItems
          .map((item: any) =>
            String(item?.name || item?.ingredient?.name || item?.ingredientName || '').trim(),
          )
          .filter(Boolean);
        const match = matchRecipeAllergens(ingredientNames, profile);
        if (match.hasMatch) {
          if (dishes.length === 1) singleMatch = match;
          hitItems.push(
            `「${dish.recipeName || '本单食谱'}」含 ${match.matchedIngredients.join('、')}`,
          );
        }
      });

      if (hitItems.length > 0) {
        const dogLabel = dogName ? `「${dogName}」` : '当前狗狗';
        checkoutAllergyWarning.value = {
          dogName,
          summaryText:
            singleMatch && dishes.length === 1
              ? buildAllergyAlertMessage(dogName, singleMatch)
              : `本单部分食谱含有${dogLabel}过敏的食材：${hitItems.join('；')}。`,
          items: hitItems,
          confirmed: false,
        };
      }
    } catch {
      // 兜底查询失败不阻塞正常结算
    }
  })();
  fallbackAllergyPromise = task;
  await task;
  if (fallbackAllergyPromise === task) {
    fallbackAllergyPromise = null;
  }
}

async function checkFallbackTastingPackAllergyWarning(
  tastingPackId: string,
  selectedAllergyDogId = 'all',
) {
  const task = (async () => {
    try {
      const [packRes, dogsRes] = await Promise.all([
        request<any>({
          url: `/tasting-packs/${encodeURIComponent(tastingPackId)}`,
          method: 'GET',
          quiet: true,
          suppressErrorToast: true,
        }),
        dogApi.list(),
      ]);
      const packItems: any[] = Array.isArray(packRes?.data?.pack?.items)
        ? packRes.data.pack.items
        : [];
      const allDogs: any[] =
        dogsRes?.code === 0 && Array.isArray(dogsRes?.data) ? dogsRes.data : [];
      const dogs =
        selectedAllergyDogId && selectedAllergyDogId !== 'all'
          ? allDogs.filter((d) => String(d.id) === String(selectedAllergyDogId))
          : allDogs;
      if (packItems.length === 0 || dogs.length === 0) return;

      const profiles = (
        await Promise.all(
          dogs.map(async (dog) => {
            try {
              const pRes: any = await dogApi.allergenProfile(dog.id);
              const normalized =
                pRes?.code === 0 ? normalizeDogAllergenProfile(pRes.data) : null;
              return normalized && normalized.hasAnyAllergen
                ? { name: String(dog.name || '狗狗'), profile: normalized }
                : null;
            } catch {
              return null;
            }
          }),
        )
      ).filter(Boolean) as Array<{ name: string; profile: any }>;

      if (profiles.length === 0) return;
      const conflictLines: string[] = [];
      for (const dish of packItems) {
        const names: string[] =
          Array.isArray(dish?.ingredientNames) && dish.ingredientNames.length > 0
            ? dish.ingredientNames
            : String(dish?.mainIngredientsSummary || '')
                .split(/[、,，/]+/)
                .map((s: string) => s.trim())
                .filter(Boolean);
        const hits: string[] = [];
        for (const dog of profiles) {
          const m = matchRecipeAllergens(names, dog.profile);
          if (m.hasMatch) {
            hits.push(`${dog.name}（含 ${m.matchedIngredients.join('、')}）`);
          }
        }
        if (hits.length > 0) {
          conflictLines.push(`「${dish.name || '食谱'}」：${hits.join('、')}`);
        }
      }

      if (conflictLines.length > 0) {
        checkoutAllergyWarning.value = {
          summaryText: `本试吃装含过敏食材：${conflictLines.join('；')}。`,
          items: conflictLines,
          confirmed: false,
        };
      }
    } catch {
      // 兜底失败不阻塞结算
    }
  })();
  fallbackAllergyPromise = task;
  await task;
  if (fallbackAllergyPromise === task) {
    fallbackAllergyPromise = null;
  }
}

async function submitOrder(hasRefreshedSnapshot = false) {
  if ((submitting.value && !hasRefreshedSnapshot) || repricing.value) return;

  // 等待在途兜底过敏查询结束，避免弱网抢点跳过确认
  if (fallbackAllergyPromise) {
    await fallbackAllergyPromise;
  }

  // 补丁 5：若在前置页已确认过本次过敏提醒，这里不重复弹窗；
  // 只有未在前置页确认时，付款前兜底弹一次二次确认弹窗。
  if (
    checkoutAllergyWarning.value &&
    !checkoutAllergyWarning.value.confirmed
  ) {
    const cleanSummary = checkoutAllergyWarning.value.summaryText
      .replace(/[，,]\s*购买前请再次确认[。.]?$/, '。')
      .trim();
    const okAllergy = await confirmAllergyModal({
      title: '过敏原确认',
      content: `${cleanSummary}确认还要继续支付吗？`,
      confirmText: '确认继续',
      cancelText: '返回调整',
    });
    if (!okAllergy) return;
    checkoutAllergyWarning.value = {
      ...checkoutAllergyWarning.value,
      confirmed: true,
    };
  }

  if (!activeSelfUse.value && !selectedAddress.value) {
    uni.pageScrollTo({ scrollTop: 0, duration: 250 });
    uni.showModal({
      title: '请先添加收货地址',
      content: '我们需要收货地址才能安排制作与顺丰冷链配送。',
      confirmText: '去添加',
      cancelText: '稍后再说',
      success: (res) => {
        if (res.confirm) {
          goToAddAddress();
        }
      },
    });
    return;
  }

  if (!isStockOrder.value && !selectedProductionDate.value) {
    uni.showToast({
      title: '请先选择制作日期',
      icon: 'none',
    });
    return;
  }

  if (!pricingSnapshotId.value) {
    uni.showToast({
      title: '价格快照已失效',
      icon: 'none',
    });
    return;
  }

  const dateBeforeSync = selectedProductionDate.value;
  syncProductionDateFloor();
  if (!isStockOrder.value && selectedProductionDate.value !== dateBeforeSync) {
    cutoffShiftedNotice.value = `已过 6:00 截单，制作日已顺延至 ${formatDisplayDate(selectedProductionDate.value)}，请确认后支付。`;
    trackTelemetryEvent({
      eventType: 'FRICTION',
      eventName: 'checkout_cutoff_shifted',
      funnelKey: 'fresh_food',
      properties: { reason: 'after_6am_cutoff' },
    });
    uni.pageScrollTo({ scrollTop: 0, duration: 250 });
    uni.showToast({
      title: '制作日期已更新，请确认后重新提交',
      icon: 'none',
    });
    return;
  }

  if (!canSubmitOrder.value) return;

  // 立即加提交锁防止双击并发建单（同步于首次 await 之前，仍保留微信点击手势上下文）
  submitting.value = true;
  let submittedOrderId = pendingCreatedOrderId.value;
  let confirmedOrder = pendingOrderConfirmed.value;

  try {
    // 趁着用户直接点击「立即支付」的手势同步拉起微信发货通知订阅（快照过期自动重试时复用已选结果）
    if (
      !activeSelfUse.value &&
      !hasRefreshedSnapshot &&
      !submittedOrderId &&
      !pendingShippingSubscribeChoice.value
    ) {
      pendingShippingSubscribeChoice.value =
        await requestFreshShippingSubscription();
    }

    if (!(await ensurePhoneBound('checkout'))) return;

    uni.showLoading({ title: '提交中...' });

    if (!submittedOrderId) {
      const createRes = await request({
        url: '/orders',
        method: 'POST',
        suppressErrorToast: true,
        data: {
          type: isStockOrder.value ? 'TASTING_PACK' : 'FRESH_FOOD',
          ...(activeSelfUse.value
            ? { isSelfUse: true }
            : { addressId: selectedAddress.value!.id }),
          snapshotId: pricingSnapshotId.value,
          ...(isStockOrder.value
            ? {}
            : { targetProductionDate: selectedProductionDate.value }),
          customerNote: customerNote.value.trim() || undefined,
        },
      });

      if (createRes.code !== 0) {
        throw new Error(createRes.message || '创建订单失败');
      }

      submittedOrderId = createRes.data.id;
      pendingCreatedOrderId.value = submittedOrderId;
      pendingOrderIsSelfUse.value =
        activeSelfUse.value || Boolean(createRes.data?.isSelfUse);

      if (pendingShippingSubscribeChoice.value && !pendingOrderIsSelfUse.value) {
        const choiceToRecord = pendingShippingSubscribeChoice.value;
        pendingShippingSubscribeChoice.value = null;
        void recordShippingNotificationSubscription(
          submittedOrderId,
          choiceToRecord,
        ).catch(() => {});
      }

      // 若本次从鲜食购物车下单，成功建单后清理已结算食谱；同时清除临时直购缓存防跨单残留
      const storedCartCfg = (uni.getStorageSync('direct_buy_order_config') ||
        {}) as Record<string, any>;
      if (storedCartCfg.fromFreshCart) {
        const settledIds: string[] = Array.isArray(storedCartCfg.cartRecipeIds)
          ? storedCartCfg.cartRecipeIds
          : (orderConfig.value.multiItems || []).map((it: any) => it.recipeId);
        if (settledIds.length > 0) {
          removeFreshCartItems(settledIds);
        }
      }
      try {
        uni.removeStorageSync('direct_buy_order_config');
      } catch {
        // ignore storage error
      }
    }

    const orderId = submittedOrderId;

    if (pendingOrderIsSelfUse.value) {
      uni.hideLoading();
      uni.showToast({
        title: '内部自用单已生成，等待采购排产',
        icon: 'none',
      });
      uni.redirectTo({
        url: `/pages/order-detail/index?orderId=${orderId}`,
      });
      return;
    }

    if (!confirmedOrder) {
      const confirmRes = await request({
        url: `/orders/${orderId}/confirm`,
        method: 'POST',
      });

      if (confirmRes.code !== 0) {
        throw new Error(confirmRes.message || '确认订单失败');
      }
      confirmedOrder = true;
      pendingOrderConfirmed.value = true;
    }

    trackFunnelEvent({
      eventName: 'order_submitted',
      step: 'order_submitted',
      recipeId: orderConfig.value.recipeId,
      dogId: orderConfig.value.dogId,
      orderId,
      properties: {
        amountTotal: totalAmount.value,
        hadAddress: Boolean(selectedAddress.value?.id),
      },
    });

    uni.showLoading({ title: '调起支付中...' });
    const payRes = await createWechatPayment(orderId);
    if (payRes.code !== 0 || !payRes.data) {
      throw new Error(payRes.message || '发起微信支付失败');
    }

    uni.hideLoading();
    await requestWechatOrderPayment(payRes.data, {
      funnelKey: isStockOrder.value ? 'tasting_pack' : 'fresh_food',
      orderId,
      channel: isStockOrder.value ? 'tasting_pack' : 'fresh_food',
    });

    uni.redirectTo({
      url: `/pages/order-detail/index?orderId=${orderId}&paymentSuccess=1`,
    });
  } catch (error: any) {
    console.error('Submit order error:', error);
    if (
      !submittedOrderId &&
      isPricingSnapshotExpiredError(error) &&
      !hasRefreshedSnapshot
    ) {
      uni.hideLoading();
      const refreshed = await refreshDirectBuyPricingSnapshot();
      if (!refreshed.success) return;

      if (
        refreshed.priceChanged &&
        refreshed.previousAmount !== undefined &&
        refreshed.nextAmount !== undefined
      ) {
        priceRefreshNotice.value = `报价已更新（¥${refreshed.previousAmount.toFixed(2)} → ¥${refreshed.nextAmount.toFixed(2)}），请核对后支付。`;
      }

      if (refreshed.priceChanged && refreshed.etaChanged) {
        uni.showToast({
          title: '价格与预计发货日已更新，请确认后重新提交',
          icon: 'none',
        });
        return;
      }
      if (refreshed.priceChanged) {
        uni.showToast({
          title: '价格已更新，请确认后重新提交',
          icon: 'none',
        });
        return;
      }
      if (refreshed.etaChanged) {
        const nextDateText = refreshed.nextShippingDate
          ? formatDisplayDate(refreshed.nextShippingDate)
          : '';
        uni.showToast({
          title: nextDateText
            ? `预计发货日已更新为${nextDateText}，请确认后重新提交`
            : '预计发货日已更新，请确认后重新提交',
          icon: 'none',
        });
        return;
      }
      submitting.value = false;
      await submitOrder(true);
      return;
    }

    if (confirmedOrder && submittedOrderId) {
      uni.hideLoading();
      const redirectToOrderDetail = () => {
        uni.redirectTo({
          url: `/pages/order-detail/index?orderId=${submittedOrderId}`,
        });
      };
      uni.showModal({
        title: '支付未完成',
        content: '未扣款，订单已为您保留在待付款',
        showCancel: false,
        confirmText: '查看订单',
        success: redirectToOrderDetail,
        fail: redirectToOrderDetail,
      });
    } else if (submittedOrderId) {
      const redirectToOrderDetail = () => {
        uni.redirectTo({
          url: `/pages/order-detail/index?orderId=${submittedOrderId}`,
        });
      };
      uni.showModal({
        title: '订单已生成',
        content: `${error.message || '订单确认未完成'}，请前往订单详情核对后继续处理。`,
        showCancel: false,
        success: redirectToOrderDetail,
        fail: redirectToOrderDetail,
      });
    } else {
      uni.showToast({
        title: error.message || '提交失败',
        icon: 'none',
      });
    }
  } finally {
    submitting.value = false;
    uni.hideLoading();
  }
}

// ========== 页面跳转 ==========
function goToAddressList() {
  showAddressSelector.value = false;
  const selectedParam = selectedAddress.value?.id
    ? `&selectedId=${encodeURIComponent(selectedAddress.value.id)}`
    : '';
  uni.navigateTo({
    url: `/pages/address-list/index?mode=select${selectedParam}`,
  });
}

function goToAddAddress() {
  uni.navigateTo({
    url: '/pages/address-edit/index?directSelect=1',
  });
}

function goToAddAddressFromSheet() {
  showAddressSelector.value = false;
  uni.navigateTo({
    url: '/pages/address-edit/index?directSelect=1',
  });
}

function goToEditAddress(addressId: string) {
  showAddressSelector.value = false;
  uni.navigateTo({
    url: `/pages/address-edit/index?id=${encodeURIComponent(addressId)}&directSelect=1`,
  });
}
</script>

<style scoped>
.checkout-page {
  min-height: 100vh;
  background-color: #f0f3e9;
  padding: 20rpx 20rpx calc(196rpx + env(safe-area-inset-bottom));
  box-sizing: border-box;
}

.section {
  background-color: #fbfcf7;
  border: 1rpx solid #e3e6d4;
  border-radius: 26rpx;
  box-shadow: 0 8rpx 22rpx rgba(30, 46, 36, 0.04);
  padding: 24rpx;
  margin-bottom: 18rpx;
}

.section-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16rpx;
  margin-bottom: 18rpx;
}

.title-text {
  font-size: 30rpx;
  font-weight: 700;
  color: #26261f;
}

/* 内联提醒条（跨 6 点 / 报价刷新） */
.inline-alert {
  display: flex;
  align-items: flex-start;
  gap: 12rpx;
  padding: 14rpx 18rpx;
  margin-bottom: 18rpx;
  border-radius: 16rpx;
  background-color: #f6efe0;
  border: 1rpx solid rgba(176, 141, 79, 0.45);
}

.inline-alert-badge {
  width: 30rpx;
  height: 30rpx;
  line-height: 30rpx;
  text-align: center;
  border-radius: 50%;
  background-color: #b08d4f;
  color: #fbfcf7;
  font-size: 20rpx;
  font-weight: 700;
  flex-shrink: 0;
  margin-top: 2rpx;
}

.inline-alert-text {
  flex: 1;
  font-size: 23rpx;
  line-height: 1.45;
  color: #8a6b33;
}

/* 0. 内部自用单 */
.self-use-toggle-section {
  padding: 20rpx 24rpx;
  border-color: #99ddd4;
  background-color: #eef9f7;
}

.self-use-toggle-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16rpx;
}

.self-use-toggle-copy {
  flex: 1;
  min-width: 0;
}

.self-use-toggle-heading {
  display: flex;
  align-items: center;
  gap: 10rpx;
}

.self-use-toggle-title {
  font-size: 27rpx;
  font-weight: 700;
  color: #0f766e;
}

.self-use-toggle-desc {
  display: block;
  margin-top: 6rpx;
  font-size: 22rpx;
  color: #115e59;
}

.self-use-pill {
  display: inline-block;
  padding: 2rpx 12rpx;
  border-radius: 999rpx;
  font-size: 20rpx;
  font-weight: 700;
  color: #0f766e;
  background-color: #ccfbf1;
  border: 1rpx solid #5eead4;
}

.self-use-pill--sm {
  font-size: 18rpx;
  padding: 2rpx 10rpx;
}

.self-use-address-banner {
  display: flex;
  align-items: center;
  gap: 12rpx;
  padding: 22rpx 24rpx;
  background-color: #eef9f7;
  border-color: #99ddd4;
}

.self-use-address-text {
  font-size: 26rpx;
  color: #0f766e;
  font-weight: 600;
}

/* 1. 收货地址卡片 */
.address-section {
  padding: 0;
  overflow: hidden;
}

.address-card {
  display: flex;
  align-items: center;
  gap: 20rpx;
  padding: 26rpx 24rpx;
}

.address-card:active {
  background-color: #f3f5ec;
}

.address-pin {
  width: 60rpx;
  height: 60rpx;
  border-radius: 50%;
  background-color: #ebf1e7;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.address-pin--empty {
  background-color: #f6efe0;
}

.address-pin-text {
  font-size: 26rpx;
  font-weight: 700;
  color: #1e3a2f;
}

.address-pin-text--empty {
  font-size: 32rpx;
  color: #b08d4f;
}

.address-info {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 8rpx;
}

.address-header {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 10rpx;
}

.recipient {
  font-size: 29rpx;
  font-weight: 700;
  color: #26261f;
}

.recipient-phone {
  font-size: 26rpx;
  color: #6b6653;
}

.default-badge {
  padding: 2rpx 10rpx;
  background-color: #f6efe0;
  border: 1rpx solid rgba(176, 141, 79, 0.4);
  color: #8a6b33;
  font-size: 20rpx;
  font-weight: 600;
  border-radius: 6rpx;
}

.detail {
  font-size: 26rpx;
  color: #3e3c31;
  line-height: 1.45;
  word-break: break-all;
}

.arrow {
  font-size: 36rpx;
  color: #968f6d;
  line-height: 1;
  flex-shrink: 0;
}

.no-address-card {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 20rpx;
  padding: 28rpx 24rpx;
}

.no-address-left {
  display: flex;
  align-items: center;
  gap: 20rpx;
  flex: 1;
  min-width: 0;
}

.no-address-copy {
  display: flex;
  flex-direction: column;
  gap: 6rpx;
}

.empty-title {
  font-size: 29rpx;
  font-weight: 700;
  color: #26261f;
}

.empty-sub {
  font-size: 23rpx;
  color: #6b6653;
}

.btn-add-address {
  height: 64rpx;
  padding: 0 28rpx;
  background: linear-gradient(150deg, #274d3d 0%, #1e3a2f 100%);
  border: 1rpx solid rgba(216, 188, 133, 0.45);
  color: #f3eddd;
  border-radius: 999rpx;
  font-size: 25rpx;
  font-weight: 600;
  flex-shrink: 0;
}

.address-accent-bar {
  height: 6rpx;
  background: repeating-linear-gradient(
    -45deg,
    #1e3a2f 0rpx,
    #1e3a2f 18rpx,
    transparent 18rpx,
    transparent 26rpx,
    #b08d4f 26rpx,
    #b08d4f 44rpx,
    transparent 44rpx,
    transparent 52rpx
  );
  opacity: 0.5;
}

/* 2. 冷链履约与制作日期 */
.schedule-rule {
  font-size: 22rpx;
  color: #6b6653;
  flex-shrink: 0;
}

.schedule-badge {
  padding: 4rpx 16rpx;
  border-radius: 999rpx;
  background-color: #ebf1e7;
  color: #1e3a2f;
  font-size: 22rpx;
  font-weight: 600;
}

.quick-date-grid {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 12rpx;
  margin-bottom: 18rpx;
}

.quick-date-picker {
  width: 100%;
  height: 100%;
  display: block;
}

.quick-date-pill {
  width: 100%;
  height: 100%;
  min-height: 92rpx;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: 14rpx 6rpx;
  border-radius: 16rpx;
  background-color: #f3f5ec;
  border: 1rpx solid #e2e6d3;
  box-sizing: border-box;
}

.quick-date-pill--more {
  background-color: #fbfcf7;
  border-color: #cfd7be;
}

.quick-date-pill.is-active {
  background-color: #1e3a2f;
  border-color: #1e3a2f;
}

.quick-date-md {
  font-size: 24rpx;
  font-weight: 700;
  color: #26261f;
  line-height: 1.25;
}

.quick-date-tag {
  font-size: 20rpx;
  color: #6b6653;
  margin-top: 4rpx;
  line-height: 1.2;
}

.quick-date-pill.is-active .quick-date-md {
  color: #f3eddd;
}

.quick-date-pill.is-active .quick-date-tag {
  color: #d8bc85;
}

.self-use-schedule-note {
  display: flex;
  align-items: center;
  gap: 12rpx;
  padding: 16rpx 18rpx;
  border-radius: 16rpx;
  background-color: #eef9f7;
  border: 1rpx solid #99ddd4;
}

.self-use-schedule-dot {
  width: 32rpx;
  height: 32rpx;
  line-height: 32rpx;
  text-align: center;
  border-radius: 50%;
  background-color: #0f766e;
  color: #ffffff;
  font-size: 20rpx;
  font-weight: 700;
  flex-shrink: 0;
}

.self-use-schedule-text {
  flex: 1;
  font-size: 23rpx;
  color: #115e59;
  line-height: 1.45;
}

.timeline-card {
  position: relative;
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 8rpx;
  padding: 18rpx 12rpx;
  border-radius: 16rpx;
  background-color: #f3f5ec;
  border: 1rpx solid #e2e6d3;
}

.timeline-line {
  position: absolute;
  top: 34rpx;
  left: 18%;
  right: 18%;
  height: 2rpx;
  background-color: #cfd7be;
}

.timeline-step {
  position: relative;
  z-index: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  text-align: center;
}

.timeline-dot {
  width: 34rpx;
  height: 34rpx;
  line-height: 34rpx;
  text-align: center;
  border-radius: 50%;
  font-size: 20rpx;
  font-weight: 700;
  box-sizing: border-box;
}

.timeline-dot--solid {
  background-color: #1e3a2f;
  color: #d8bc85;
}

.timeline-dot--gold {
  background-color: #f6efe0;
  color: #8a6b33;
  border: 1rpx solid #d4b67c;
}

.timeline-dot--outline {
  background-color: #fbfcf7;
  color: #1e3a2f;
  border: 2rpx solid #1e3a2f;
  line-height: 30rpx;
}

.timeline-step-label {
  font-size: 21rpx;
  color: #6b6653;
  margin-top: 8rpx;
}

.timeline-step-value {
  font-size: 24rpx;
  font-weight: 700;
  color: #26261f;
  margin-top: 4rpx;
}

.timeline-card--stock {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 20rpx 22rpx;
}

.timeline-stock-col {
  flex: 1;
  display: flex;
  align-items: center;
  gap: 14rpx;
}

.timeline-stock-copy {
  display: flex;
  flex-direction: column;
}

.timeline-stock-divider {
  width: 1rpx;
  height: 52rpx;
  background-color: #dce1cc;
  margin: 0 18rpx;
}

/* 3. 鲜食清单 */
.edit-config-trigger {
  padding: 8rpx 18rpx;
  border-radius: 999rpx;
  background-color: #f6efe0;
}

.edit-config-trigger.is-disabled {
  opacity: 0.5;
}

.edit-config-trigger-text {
  font-size: 23rpx;
  font-weight: 600;
  color: #8a6b33;
}

.sets-stepper {
  display: flex;
  align-items: center;
  gap: 12rpx;
}

.sets-stepper-label {
  font-size: 23rpx;
  color: #6b6653;
}

.stepper-box {
  display: flex;
  align-items: center;
  border-radius: 999rpx;
  border: 1rpx solid #cfd7be;
  background-color: #f3f5ec;
  overflow: hidden;
}

.stepper-btn {
  width: 48rpx;
  height: 46rpx;
  line-height: 46rpx;
  text-align: center;
  font-size: 28rpx;
  font-weight: 700;
  color: #1e3a2f;
}

.stepper-btn.is-disabled {
  color: #b4b9a8;
}

.stepper-val {
  min-width: 44rpx;
  text-align: center;
  font-size: 25rpx;
  font-weight: 700;
  color: #26261f;
}

.recipe-head {
  display: flex;
  align-items: center;
  gap: 18rpx;
  margin-bottom: 18rpx;
}

.recipe-cover-small {
  display: block;
  width: 144rpx;
  height: 81rpx;
  aspect-ratio: 16 / 9;
  border-radius: 12rpx;
  flex-shrink: 0;
}

.recipe-cover-placeholder {
  width: 144rpx;
  height: 81rpx;
  aspect-ratio: 16 / 9;
  border-radius: 12rpx;
  background: linear-gradient(135deg, #274d3d 0%, #1e3a2f 100%);
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.recipe-cover-placeholder text {
  font-size: 32rpx;
  font-weight: 700;
  color: #f3eddd;
}

.recipe-head-meta {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 10rpx;
}

.recipe-name {
  font-size: 30rpx;
  font-weight: 700;
  color: #26261f;
  line-height: 1.35;
}

.recipe-version {
  display: inline-block;
  flex-shrink: 0;
  padding: 4rpx 14rpx;
  border-radius: 999rpx;
  background-color: #f6efe0;
  border: 1rpx solid rgba(176, 141, 79, 0.35);
  font-size: 21rpx;
  font-weight: 600;
  color: #8a6b33;
}

/* 爱犬单行摘要 */
.dog-summary-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14rpx;
  padding: 14rpx 18rpx;
  margin-bottom: 16rpx;
  border-radius: 14rpx;
  background-color: #fbfcf7;
  border: 1rpx solid #e6e9d8;
}

.dog-summary-left {
  display: flex;
  align-items: center;
  gap: 12rpx;
  min-width: 0;
  flex: 1;
}

.dog-summary-badge {
  width: 36rpx;
  height: 36rpx;
  line-height: 36rpx;
  text-align: center;
  border-radius: 50%;
  background-color: #1e3a2f;
  color: #f3eddd;
  font-size: 20rpx;
  font-weight: 700;
  flex-shrink: 0;
}

.dog-summary-main {
  font-size: 24rpx;
  font-weight: 600;
  color: #26261f;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dog-summary-right {
  font-size: 23rpx;
  color: #6b6653;
  flex-shrink: 0;
}

/* 3 指标条 */
.metrics-strip {
  display: flex;
  align-items: center;
  padding: 16rpx 10rpx;
  border-radius: 16rpx;
  background-color: #f3f5ec;
  margin-bottom: 16rpx;
}

.metric-cell {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4rpx;
}

.metric-divider {
  width: 1rpx;
  height: 44rpx;
  background-color: #dde2cf;
}

.metric-label {
  font-size: 22rpx;
  color: #6b6653;
}

.metric-value {
  font-size: 28rpx;
  font-weight: 700;
  color: #26261f;
}

.metric-value--primary {
  color: #1e3a2f;
}

/* 多食谱明细 */
.multi-items-list {
  display: flex;
  flex-direction: column;
  gap: 12rpx;
  margin-bottom: 16rpx;
}

.multi-item-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16rpx;
  padding: 16rpx 18rpx;
  border-radius: 16rpx;
  background-color: #fbfcf7;
  border: 1rpx solid #e6e9d8;
}

.multi-item-info {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 4rpx;
}

.multi-item-name {
  font-size: 26rpx;
  font-weight: 600;
  color: #26261f;
}

.multi-item-spec {
  font-size: 22rpx;
  color: #6b6653;
}

.multi-item-tag {
  flex-shrink: 0;
  padding: 4rpx 14rpx;
  border-radius: 999rpx;
  background-color: #f6efe0;
  color: #8a6b33;
  font-size: 21rpx;
  font-weight: 600;
}

/* 分装规格 */
.package-spec-wrap {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16rpx;
  margin-bottom: 16rpx;
  padding: 0 4rpx;
}

.package-spec-label {
  font-size: 24rpx;
  color: #6b6653;
  flex-shrink: 0;
  padding-top: 4rpx;
}

.package-spec-pills {
  flex: 1;
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 10rpx;
}

.package-spec-pill {
  padding: 6rpx 16rpx;
  border-radius: 10rpx;
  background-color: #ebf1e7;
  color: #1e3a2f;
  font-size: 23rpx;
  font-weight: 600;
}

/* 制作与补剂说明（单列短句） */
.prep-summary-box {
  display: flex;
  flex-direction: column;
  gap: 10rpx;
  padding: 16rpx 18rpx;
  border-radius: 16rpx;
  background-color: #faf6ec;
  border: 1rpx solid rgba(176, 141, 79, 0.25);
  margin-bottom: 18rpx;
}

.prep-summary-row {
  display: flex;
  align-items: flex-start;
  gap: 14rpx;
}

.prep-tag {
  font-size: 22rpx;
  font-weight: 700;
  flex-shrink: 0;
  line-height: 1.45;
}

.prep-tag--gold {
  color: #8a6b33;
}

.prep-tag--green {
  color: #1e3a2f;
}

.prep-text {
  flex: 1;
  font-size: 23rpx;
  color: #3e3c31;
  line-height: 1.45;
}

/* 折叠式纯文本订单备注 */
.order-note-block {
  padding-top: 18rpx;
  border-top: 1rpx solid #eaecdc;
}

.order-note-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16rpx;
}

.order-note-title {
  font-size: 26rpx;
  font-weight: 600;
  color: #26261f;
  flex-shrink: 0;
}

.order-note-preview-wrap {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8rpx;
}

.order-note-preview {
  font-size: 24rpx;
  color: #968f6d;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.order-note-preview.has-value {
  color: #1e3a2f;
}

.order-note-arrow {
  font-size: 28rpx;
  color: #968f6d;
  flex-shrink: 0;
}

.order-note-editor {
  margin-top: 16rpx;
}

.order-note-input {
  width: 100%;
  min-height: 132rpx;
  padding: 18rpx;
  box-sizing: border-box;
  border-radius: 14rpx;
  background-color: #f3f5ec;
  border: 1rpx solid #d8dec9;
  font-size: 26rpx;
  line-height: 1.55;
  color: #26261f;
}

.order-note-count {
  display: block;
  margin-top: 8rpx;
  text-align: right;
  font-size: 21rpx;
  color: #968f6d;
}

/* 4. 费用明细与保障 */
.bill-rows {
  display: flex;
  flex-direction: column;
  gap: 14rpx;
  margin-bottom: 18rpx;
}

.bill-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 25rpx;
}

.bill-label {
  color: #6b6653;
}

.bill-label--self-use {
  color: #0f766e;
}

.bill-value {
  color: #26261f;
  font-weight: 500;
}

.bill-value--discount,
.bill-value--primary {
  color: #1e3a2f;
  font-weight: 600;
}

.bill-value--self-use {
  color: #0f766e;
  font-weight: 600;
}

.bill-total-row {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 16rpx;
  padding-top: 18rpx;
  border-top: 1rpx solid #eaecdc;
}

.bill-total-left {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 6rpx;
  min-width: 0;
}

.price-label {
  font-size: 27rpx;
  font-weight: 700;
  color: #26261f;
  white-space: nowrap;
}

.bill-unit-hint {
  font-size: 22rpx;
  color: #6b6653;
}

.price-value-wrap {
  display: flex;
  align-items: baseline;
  gap: 12rpx;
  flex-shrink: 0;
  white-space: nowrap;
}

.price-ref-strike {
  font-size: 23rpx;
  color: #968f6d;
  text-decoration: line-through;
  white-space: nowrap;
}

.price-value-large {
  font-size: 44rpx;
  font-weight: 800;
  color: #b4553f;
  line-height: 1.1;
  white-space: nowrap;
}

.checkout-assurance {
  display: flex;
  align-items: center;
  gap: 12rpx;
  margin-top: 18rpx;
  padding: 14rpx 18rpx;
  background-color: #ebf1e7;
  border: 1rpx solid #d3e0cc;
  border-radius: 14rpx;
}

.checkout-assurance-icon {
  flex-shrink: 0;
  width: 30rpx;
  height: 30rpx;
  border-radius: 50%;
  background-color: #1e3a2f;
  color: #f6efe0;
  font-size: 19rpx;
  font-weight: 700;
  text-align: center;
  line-height: 30rpx;
}

.checkout-assurance-text {
  flex: 1;
  font-size: 23rpx;
  line-height: 1.45;
  color: #1e3a2f;
}

.checkout-cancel-policy {
  margin-top: 12rpx;
  padding: 14rpx 18rpx;
  border-radius: 14rpx;
  background-color: #f6f7f1;
  border: 1rpx solid #e5e8d4;
}

.checkout-cancel-policy-title {
  font-weight: 700;
  color: #26261f;
}

.checkout-cancel-policy-text {
  font-size: 22rpx;
  line-height: 1.5;
  color: #6b6653;
}

/* 5. 底部操作栏 */
.bottom-bar {
  position: fixed;
  bottom: 0;
  left: 0;
  right: 0;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 18rpx;
  padding: 18rpx 26rpx calc(18rpx + env(safe-area-inset-bottom));
  background-color: #fbfcf7;
  border-top: 1rpx solid #e3e6d4;
  box-shadow: 0 -8rpx 26rpx rgba(30, 46, 36, 0.08);
  z-index: 100;
}

.customer-service-bottom-action {
  flex: 0 0 auto;
}

.bottom-price {
  min-width: 0;
  margin-left: auto;
  margin-right: 0;
  flex: 0 1 auto;
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 4rpx;
  overflow: hidden;
  text-align: right;
}

.bottom-total-row {
  display: flex;
  align-items: center;
  gap: 8rpx;
  max-width: 100%;
}

.bottom-total {
  font-size: 36rpx;
  color: #b4553f;
  font-weight: 800;
  line-height: 1.15;
  white-space: nowrap;
  text-align: right;
}

.bottom-estimate {
  max-width: 100%;
  font-size: 22rpx;
  color: #6b6653;
  line-height: 1.3;
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 2rpx;
  overflow: hidden;
  text-align: right;
}

.bottom-price-per-package {
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.bottom-shipping-note {
  max-width: 100%;
  font-size: 20rpx;
  color: #1e3a2f;
  white-space: nowrap;
}

.btn-submit-order {
  min-width: 240rpx;
  flex-shrink: 0;
  margin: 0;
  height: 80rpx;
  line-height: 1;
  padding: 0 28rpx;
  box-sizing: border-box;
  display: flex;
  align-items: center;
  justify-content: center;
  background: linear-gradient(150deg, #274d3d 0%, #1e3a2f 100%);
  border: 1rpx solid rgba(216, 188, 133, 0.4);
  color: #f3eddd;
  border-radius: 40rpx;
  font-size: 26rpx;
  font-weight: 700;
  white-space: nowrap;
}

.btn-submit-order.is-self-use {
  background: linear-gradient(150deg, #0f766e 0%, #115e59 100%);
  border-color: rgba(153, 221, 212, 0.5);
  color: #ffffff;
}

.btn-submit-order.is-need-address {
  background: linear-gradient(150deg, #c19b58 0%, #a47f3f 100%);
  border-color: rgba(246, 239, 224, 0.5);
  color: #fbfcf7;
}

.btn-submit-order[disabled],
.btn-submit-order.is-disabled {
  background: #eef2e4;
  border-color: #dce2ce;
  color: #968f6d;
}

/* 通用底部抽屉（地址 & 就地修改份量） */
.sheet-overlay {
  position: fixed;
  top: 0;
  left: 0;
  right: 0;
  bottom: 0;
  background-color: rgba(20, 29, 24, 0.5);
  z-index: 1000;
  display: flex;
  align-items: flex-end;
}

.sheet-panel {
  width: 100%;
  max-height: 76vh;
  background-color: #fbfcf7;
  border-radius: 32rpx 32rpx 0 0;
  display: flex;
  flex-direction: column;
}

.selector-header {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  padding: 28rpx 32rpx 22rpx;
  border-bottom: 1rpx solid #eef1e2;
}

.selector-title-wrap {
  display: flex;
  flex-direction: column;
  gap: 6rpx;
}

.selector-title {
  font-size: 32rpx;
  font-weight: 700;
  color: #26261f;
}

.selector-subtitle {
  font-size: 23rpx;
  color: #6b6653;
}

.selector-close {
  font-size: 46rpx;
  color: #6b6653;
  line-height: 1;
  padding: 0 4rpx;
}

.address-list {
  flex: 1;
  max-height: 50vh;
}

.address-list-inner {
  padding: 20rpx 24rpx;
  display: flex;
  flex-direction: column;
  gap: 16rpx;
}

.address-list-item {
  display: flex;
  align-items: center;
  gap: 18rpx;
  padding: 24rpx;
  border-radius: 20rpx;
  background-color: #ffffff;
  border: 2rpx solid #e5e8d4;
}

.address-list-item.selected {
  background-color: #f4f8f1;
  border-color: #1e3a2f;
}

.selector-radio {
  width: 38rpx;
  height: 38rpx;
  border-radius: 50%;
  border: 3rpx solid #c8d0b4;
  background-color: #ffffff;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  box-sizing: border-box;
}

.selector-radio.checked {
  background-color: #1e3a2f;
  border-color: #1e3a2f;
}

.selector-radio-tick {
  font-size: 22rpx;
  color: #f3eddd;
  font-weight: 700;
  line-height: 1;
}

.list-address-info {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 8rpx;
}

.list-address-header {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 10rpx;
}

.list-recipient {
  font-size: 28rpx;
  color: #26261f;
  font-weight: 700;
}

.list-phone {
  font-size: 25rpx;
  color: #6b6653;
}

.list-detail {
  font-size: 25rpx;
  color: #575343;
  line-height: 1.45;
  word-break: break-all;
}

.list-edit-btn {
  padding: 10rpx 18rpx;
  border-radius: 12rpx;
  background-color: #eef2e4;
  color: #1e3a2f;
  font-size: 24rpx;
  font-weight: 600;
  flex-shrink: 0;
}

.selector-footer {
  padding: 20rpx 24rpx calc(20rpx + env(safe-area-inset-bottom));
  border-top: 1rpx solid #eef1e2;
  display: flex;
  align-items: center;
  gap: 18rpx;
}

.btn-manage-address {
  height: 86rpx;
  padding: 0 34rpx;
  background-color: #eef2e4;
  color: #1e3a2f;
  border: 1rpx solid #cfd8b9;
  border-radius: 999rpx;
  font-size: 27rpx;
  font-weight: 600;
  flex-shrink: 0;
}

.btn-add-address-sheet {
  flex: 1;
  height: 86rpx;
  background: linear-gradient(150deg, #2b5040 0%, #1e3a2f 100%);
  border: 1rpx solid rgba(216, 188, 133, 0.5);
  color: #f3eddd;
  border-radius: 999rpx;
  font-size: 28rpx;
  font-weight: 600;
}

/* 就地修改份量抽屉 */
.config-sheet-body {
  max-height: 54vh;
}

.config-sheet-inner {
  padding: 24rpx;
  display: flex;
  flex-direction: column;
  gap: 20rpx;
}

.tier-grid {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 14rpx;
}

.tier-card {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: 24rpx 10rpx 20rpx;
  border-radius: 20rpx;
  background-color: #f3f5ec;
  border: 2rpx solid #e2e6d3;
  box-sizing: border-box;
}

.tier-card.is-active {
  background-color: #1e3a2f;
  border-color: #1e3a2f;
}

.tier-card.is-disabled {
  opacity: 0.55;
}

.tier-badge {
  position: absolute;
  top: -12rpx;
  right: 12rpx;
  padding: 2rpx 12rpx;
  border-radius: 999rpx;
  background-color: #f6efe0;
  color: #8a6b33;
  font-size: 19rpx;
  font-weight: 700;
}

.tier-card.is-active .tier-badge {
  background-color: #d8bc85;
  color: #1e3a2f;
}

.tier-days {
  font-size: 28rpx;
  font-weight: 700;
  color: #26261f;
}

.tier-spec {
  font-size: 21rpx;
  color: #6b6653;
  margin-top: 6rpx;
}

.tier-grams {
  font-size: 23rpx;
  font-weight: 600;
  color: #1e3a2f;
  margin-top: 8rpx;
}

.tier-unavail {
  font-size: 21rpx;
  color: #b4553f;
  margin-top: 8rpx;
}

.tier-card.is-active .tier-days,
.tier-card.is-active .tier-grams {
  color: #f3eddd;
}

.tier-card.is-active .tier-spec {
  color: #d8bc85;
}

.custom-spec-panel {
  padding: 20rpx;
  border-radius: 20rpx;
  background-color: #fbfcf7;
  border: 2rpx solid #e5e8d4;
}

.custom-spec-panel.is-active {
  background-color: #f4f8f1;
  border-color: #1e3a2f;
}

.custom-spec-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 16rpx;
}

.custom-spec-title {
  font-size: 26rpx;
  font-weight: 700;
  color: #26261f;
}

.custom-spec-switch {
  font-size: 23rpx;
  font-weight: 600;
  color: #1e3a2f;
}

.custom-rows {
  display: flex;
  flex-direction: column;
  gap: 12rpx;
}

.custom-row {
  display: flex;
  align-items: center;
  gap: 12rpx;
}

.custom-input-box {
  flex: 1;
  display: flex;
  align-items: center;
  gap: 8rpx;
  padding: 12rpx 16rpx;
  border-radius: 14rpx;
  background-color: #ffffff;
  border: 1rpx solid #d8dec9;
}

.custom-input {
  flex: 1;
  min-width: 0;
  font-size: 27rpx;
  font-weight: 700;
  color: #26261f;
}

.custom-unit {
  font-size: 22rpx;
  color: #6b6653;
  flex-shrink: 0;
}

.custom-times {
  font-size: 26rpx;
  font-weight: 700;
  color: #6b6653;
}

.custom-del {
  padding: 10rpx 14rpx;
  border-radius: 10rpx;
  background-color: #f7e9e3;
  color: #b4553f;
  font-size: 22rpx;
  font-weight: 600;
}

.custom-spec-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-top: 14rpx;
}

.custom-total-hint {
  font-size: 22rpx;
  color: #6b6653;
}

.custom-total-hint.is-error {
  color: #b4553f;
}

.custom-add-link {
  font-size: 23rpx;
  font-weight: 600;
  color: #1e3a2f;
}

.multi-draft-card {
  padding: 18rpx;
  border-radius: 18rpx;
  background-color: #f3f5ec;
  border: 1rpx solid #e2e6d3;
}

.multi-draft-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12rpx;
  margin-bottom: 14rpx;
}

.multi-draft-name {
  font-size: 26rpx;
  font-weight: 700;
  color: #26261f;
}

.multi-draft-spec {
  font-size: 22rpx;
  color: #6b6653;
  flex-shrink: 0;
}

.multi-draft-days {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 12rpx;
}

.multi-day-chip {
  padding: 12rpx 0;
  border-radius: 14rpx;
  text-align: center;
  background-color: #fbfcf7;
  border: 1rpx solid #d8dec9;
}

.multi-day-chip.is-active {
  background-color: #1e3a2f;
  border-color: #1e3a2f;
}

.multi-day-chip-text {
  font-size: 24rpx;
  font-weight: 600;
  color: #26261f;
}

.multi-day-chip.is-active .multi-day-chip-text {
  color: #f3eddd;
}

.config-editor-error {
  font-size: 23rpx;
  color: #b4553f;
}

.config-sheet-footer {
  padding: 18rpx 24rpx calc(20rpx + env(safe-area-inset-bottom));
  border-top: 1rpx solid #eef1e2;
}

.btn-confirm-config {
  width: 100%;
  height: 86rpx;
  border-radius: 999rpx;
  background: linear-gradient(150deg, #274d3d 0%, #1e3a2f 100%);
  border: 1rpx solid rgba(216, 188, 133, 0.45);
  color: #f3eddd;
  font-size: 28rpx;
  font-weight: 700;
}

.btn-confirm-config[disabled] {
  opacity: 0.65;
}

.multi-item-name-line {
  display: flex;
  align-items: center;
  gap: 8rpx;
  flex-wrap: wrap;
}

.multi-item-price {
  font-size: 27rpx;
  font-weight: 700;
  color: #1e3a2f;
  flex-shrink: 0;
}

.multi-draft-head-right {
  display: flex;
  align-items: center;
  gap: 14rpx;
}

.multi-draft-remove {
  font-size: 22rpx;
  color: #dc2626;
  padding: 4rpx 8rpx;
}
.checkout-allergy-banner {
  background: #fbf4f1 !important;
  border: 1rpx solid #e7cfc6 !important;
  display: flex;
  flex-direction: column;
  gap: 8rpx;
}

.checkout-allergy-head {
  display: flex;
  align-items: center;
  gap: 10rpx;
}

.checkout-allergy-badge {
  width: 32rpx;
  height: 32rpx;
  border-radius: 50%;
  background: #b4553f;
  color: #fbfcf7;
  font-size: 20rpx;
  font-weight: 700;
  line-height: 32rpx;
  text-align: center;
  flex-shrink: 0;
}

.checkout-allergy-title {
  font-size: 26rpx;
  font-weight: 700;
  color: #9c4531;
}

.checkout-allergy-body {
  padding-left: 42rpx;
  font-size: 23rpx;
  color: #6b6653;
  line-height: 1.55;
}
</style>
