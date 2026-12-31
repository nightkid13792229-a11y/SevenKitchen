<template>
  <view class="order-detail-page">
    <!-- 加载失败错误态 -->
    <view v-if="loadError" class="order-error-state">
      <view class="order-error-badge">!</view>
      <text class="order-error-title">加载失败</text>
      <text class="order-error-desc">订单可能不存在，或网络暂时异常，请稍后重试</text>
      <view class="order-error-actions">
        <button class="order-error-btn retry" @tap="retryLoadOrder">
          重试
        </button>
        <button class="order-error-btn back" @tap="goBackToList">
          返回列表
        </button>
      </view>
    </view>

    <view v-else-if="order" class="order-detail">
      <!-- 订单类型标签 -->
      <!-- 首屏主卡（2026-10-30）：进度、商品、金额、预计发货一次说完 -->
      <view class="section hero-section">
        <view class="hero-top">
          <view class="hero-kind-wrap">
            <view class="hero-kind"><view class="hero-kind-dot" /><text>鲜食</text></view>
            <text v-if="isStockOrder" class="hero-tasting-tag">试吃装</text>
            <text v-if="order.isSelfUse" class="hero-self-use-tag">内部自用</text>
          </view>
          <text
            class="hero-status"
            :style="{ color: getStatusColor(order) }"
          >{{ getStatusText(order) }}</text>
        </view>

        <OrderProgressSteps
          class="hero-progress"
          kind="food"
          :status="order.status"
          :is-tasting-pack="isStockOrder"
        />

        <view v-if="heroEtaText" class="hero-eta">
          <text class="hero-eta__text">{{ heroEtaText }}</text>
        </view>

        <view class="hero-price-row">
          <text class="hero-price-label">{{
            order.status === 'PENDING_PAYMENT' ? '待付金额' : '实付金额'
          }}</text>
          <text class="hero-price-value">¥{{ formatAmount(order.amountTotal ?? order.totalAmount) }}</text>
        </view>

        <view class="hero-foot">
          <text class="hero-no" @tap="copyOrderId">
            订单号 {{ order.orderNo || formatOrderId(order.id) }}
            <text class="hero-no__copy">复制</text>
          </text>
          <text class="hero-time">{{ formatMonthDayTime(order.createdAt) }}</text>
        </view>
      </view>

      <!-- 商品信息 -->
      <view class="section items-section">

        <!-- 按狗狗分组 -->
        <view
          v-for="group in groupedItems"
          :key="group.dogId"
          class="dog-group"
        >
          <!-- 订单商品列表 -->
          <view
            v-for="item in group.items"
            :key="item.id"
            class="order-item-card"
          >
            <!-- 第1层：食谱名 + 分装概览 -->
            <view class="item-header">
              <view class="product-head-info">
                <view class="product-title-row">
                  <text class="recipe-name">{{ item.recipeSnapshot?.name }}</text>
                  <text
                    v-if="recipeVersionLabel(item)"
                    class="recipe-version"
                  >{{ recipeVersionLabel(item) }}</text>
                  <text
                    v-if="item.discountTag"
                    class="recipe-discount-pill"
                  >已享{{ item.discountTag }}</text>
                </view>
                <text class="product-sub">{{
                  productPackageSummary(item)
                }}</text>
                <text
                  v-if="item.itemDisplayTotal !== undefined && item.itemDisplayTotal !== null"
                  class="product-unit-price"
                >
                  实付 ¥{{ Number(item.itemDisplayTotal).toFixed(2) }}
                  <text v-if="item.packageCount > 0">（约 ¥{{ (Number(item.itemDisplayTotal) / item.packageCount).toFixed(2) }}/袋）</text>
                </text>
                <text
                  v-else-if="order.amountTotal && getTotalPackageCount()"
                  class="product-unit-price"
                  >单价 ¥{{ calculatePricePerPackage() }}/袋</text
                >
                <text v-if="isStockOrder" class="nutrition-standard"
                  >试吃装 · 100g/袋</text
                >
              </view>
            </view>

            <!-- 试吃装：16:9 食谱卡片 + 勾选复购 / 去定制（未付款/已取消仅只读展示） -->
            <view v-if="isStockOrder && stockDishes.length" class="tasting-dishes-card">
              <view class="tasting-dishes-head">
                <text class="tasting-dishes-title">
                  {{
                    canPickTastingDishes
                      ? `包含 ${stockDishes.length} 道食谱（勾选喜爱的食谱可合并预定或定制）`
                      : `包含 ${stockDishes.length} 道食谱`
                  }}
                </text>
              </view>
              <view
                v-for="dish in stockDishes"
                :key="dish.recipeId"
                class="tasting-dish-row"
                :class="{ disabled: dish.isAvailable === false }"
                @tap="canPickTastingDishes && toggleTastingDish(dish)"
              >
                <view
                  v-if="canPickTastingDishes"
                  class="dish-checkbox"
                  :class="{
                    checked: isTastingDishSelected(dish.recipeId),
                    disabled: dish.isAvailable === false,
                  }"
                >
                  <text v-if="isTastingDishSelected(dish.recipeId)">✓</text>
                </view>
                <view class="tasting-dish-thumb-wrap">
                  <image
                    v-if="dish.coverImageUrl"
                    class="tasting-dish-thumb"
                    :src="dish.coverImageUrl"
                    mode="aspectFill"
                  />
                </view>
                <view class="tasting-dish-info">
                  <text class="tasting-dish-name">{{ dish.name }}</text>
                  <text v-if="dish.isAvailable === false" class="tasting-dish-off">
                    该食谱已下架
                  </text>
                  <text v-else class="tasting-dish-spec">{{
                    tastingOrderSets > 1
                      ? `每套 ${tastingBagsPerRecipe} 袋 × ${tastingPackSpecG}g`
                      : `${tastingBagsPerRecipe} 袋 × ${tastingPackSpecG}g`
                  }}</text>
                </view>
                <view
                  v-if="canPickTastingDishes && dish.isAvailable !== false"
                  class="dish-book-btn"
                  @tap.stop="bookSingleTastingDish(dish)"
                >
                  预定
                </view>
                <text v-else-if="dish.isAvailable === false" class="dish-off-pill">已下架</text>
              </view>

              <view
                v-if="canPickTastingDishes && selectedTastingDishes.length > 0"
                class="tasting-pick-bar"
              >
                <view
                  class="pick-btn-ghost"
                  @tap="goCustomWithSelectedDishes"
                >
                  按这 {{ selectedTastingDishes.length }} 道去定制
                </view>
                <view
                  class="pick-btn-primary"
                  @tap="bookSelectedTastingDishes"
                >
                  预定选中的 {{ selectedTastingDishes.length }} 道
                </view>
              </view>
            </view>
            <!-- 原料清单：一条摘要，点开看全部（2026-11-09） -->
            <view
              class="ingredients-section"
              v-if="
                item.recipeSnapshot?.items &&
                item.recipeSnapshot.items.length > 0
              "
            >
              <view class="ing-bar" @tap="toggleIngredients(item.id)">
                <text class="ing-title">原料清单</text>
                <text class="ing-count">{{ item.recipeSnapshot.items.length }} 种</text>
                <text
                  v-if="procurementBadgeText"
                  class="ing-pill"
                  :class="{ pending: actualProcurement?.status !== 'COMPLETED' }"
                  >{{ procurementBadgeText }}</text
                >
                <text class="ing-toggle">{{
                  isIngredientSectionOpen(item.id) ? '收起 ▲' : '展开 ▼'
                }}</text>
              </view>

              <view
                v-if="isIngredientSectionOpen(item.id)"
                class="ingredients-content"
              >
                <text v-if="procurementStatusText" class="procurement-note">{{
                  procurementStatusText
                }}</text>

                <view
                  v-if="foodIngredients(item).length"
                  class="ingredient-group"
                >
                  <view class="category-title"
                    >食材 {{ foodIngredientCount(item) }}</view
                  >
                  <view
                    v-for="(ingredient, iIdx) in foodIngredients(item)"
                    :key="ingredient.ingredient_id || iIdx"
                    class="ingredient-item proc-row"
                    @longpress="showIngredientDetail(ingredient, item)"
                  >
                    <view class="proc-top">
                      <text class="proc-name">{{ ingredient.name }}</text>
                      <text class="proc-amount">{{
                        ingredientAmountText(ingredient, item)
                      }}</text>
                    </view>
                    <view
                      v-if="getProcurementDisclosure(ingredient)"
                      class="proc-meta"
                    >
                      <text
                        class="proc-tag"
                        :class="{
                          inventory:
                            getProcurementDisclosure(ingredient)?.source ===
                            'FROM_INVENTORY',
                        }"
                        >{{
                          getProcurementDisclosure(ingredient)?.source ===
                          'FROM_INVENTORY'
                            ? '来自库存'
                            : '本单采购'
                        }}</text
                      >
                      <text
                        v-if="getProcurementDisclosure(ingredient)?.channel"
                        class="proc-text"
                        >{{ getProcurementDisclosure(ingredient)?.channel }}</text
                      >
                      <text
                        v-if="
                          getProcurementDisclosure(ingredient)?.channel &&
                          getProcurementDisclosure(ingredient)?.productName
                        "
                        class="proc-dot"
                        >·</text
                      >
                      <text
                        v-if="getProcurementDisclosure(ingredient)?.productName"
                        class="proc-text"
                        >{{
                          getProcurementDisclosure(ingredient)?.productName
                        }}</text
                      >
                    </view>
                  </view>
                </view>

                <view
                  v-if="supplementIngredients(item).length"
                  class="ingredient-group"
                >
                  <view class="category-title"
                    >补剂 {{ supplementIngredientCount(item) }}</view
                  >
                  <view
                    v-for="(ingredient, iIdx) in supplementIngredients(item)"
                    :key="ingredient.ingredient_id || iIdx"
                    class="ingredient-item proc-row"
                    @longpress="showIngredientDetail(ingredient, item)"
                  >
                    <view class="proc-top">
                      <text class="proc-name">{{ ingredient.name }}</text>
                      <text class="proc-amount">{{
                        ingredientAmountText(ingredient, item)
                      }}</text>
                    </view>
                    <view
                      v-if="getProcurementDisclosure(ingredient)"
                      class="proc-meta"
                    >
                      <text
                        class="proc-tag"
                        :class="{
                          ref:
                            getProcurementDisclosure(ingredient)?.source !==
                            'ORDER_PURCHASE',
                        }"
                        >{{
                          getProcurementDisclosure(ingredient)?.source ===
                          'ORDER_PURCHASE'
                            ? '本单采购'
                            : '库存商品'
                        }}</text
                      >
                      <text
                        v-if="getProcurementDisclosure(ingredient)?.channel"
                        class="proc-text"
                        >{{ getProcurementDisclosure(ingredient)?.channel }}</text
                      >
                      <text
                        v-if="
                          getProcurementDisclosure(ingredient)?.channel &&
                          (getProcurementDisclosure(ingredient)?.brand ||
                            getProcurementDisclosure(ingredient)?.productName)
                        "
                        class="proc-dot"
                        >·</text
                      >
                      <text
                        v-if="getProcurementDisclosure(ingredient)?.brand"
                        class="proc-text"
                        >{{ getProcurementDisclosure(ingredient)?.brand }}</text
                      >
                      <text
                        v-if="
                          getProcurementDisclosure(ingredient)?.brand &&
                          getProcurementDisclosure(ingredient)?.productName
                        "
                        class="proc-dot"
                        >·</text
                      >
                      <text
                        v-if="getProcurementDisclosure(ingredient)?.productName"
                        class="proc-text"
                        >{{
                          getProcurementDisclosure(ingredient)?.productName
                        }}</text
                      >
                    </view>
                  </view>
                </view>
              </view>
            </view>
          </view>
        </view>

      </view>

      <view v-if="customerRequirementText" class="section order-note-card">
        <text class="order-note-card-label">你的备注</text>
        <text class="order-note-card-text">{{ customerRequirementText }}</text>
      </view>

      <!-- 收货与配送（2026-10-30 合并：地址、预计时间、购买人） -->
      <view class="section delivery-section">
        <view class="section-title">收货与配送</view>

        <view class="info-row address-row">
          <text class="label">收货地址:</text>
          <view class="address-content">
            <template v-if="order.address">
              <text class="value address-value">
                {{ order.address.recipientName }}
                {{ getOrderAddressPhone(order.address) }}
                {{ getOrderAddressRegionText(order.address) }}
                {{ getOrderAddressDetail(order.address) }}
              </text>
              <view class="address-actions">
                <button class="btn-copy-address" @tap="copyAddress">
                  复制
                </button>
                <button
                  v-if="canEditAddress"
                  class="btn-edit"
                  @tap="changeAddress"
                >
                  更换
                </button>
                <button
                  v-if="canEditAddress && isStaffOrAdmin"
                  class="btn-edit btn-edit-secondary"
                  @tap="openEditAddressForm"
                >
                  编辑地址
                </button>
              </view>
            </template>
            <template v-else>
              <text class="value address-value address-empty-text"
                >暂未录入收货地址</text
              >
              <view v-if="canEditAddress" class="address-actions">
                <button
                  v-if="isStaffOrAdmin"
                  class="btn-edit"
                  @tap="openAddressSelect"
                >
                  选择已有地址
                </button>
                <button
                  v-if="isStaffOrAdmin"
                  class="btn-edit"
                  @tap="openCreateAddressForm"
                >
                  录入新地址
                </button>
                <button v-else class="btn-edit" @tap="changeAddress">
                  添加地址
                </button>
              </view>
              <text v-else class="address-lock-hint">已发货后不可修改</text>
            </template>
          </view>
        </view>

        <view class="info-row" v-if="!isStockOrder && order.targetProductionDate">
          <text class="label">目标制作日期:</text>
          <text class="value">{{
            formatMonthDay(formatShanghaiDateOnly(order.targetProductionDate))
          }}</text>
          <picker
            v-if="canEditDate"
            mode="date"
            :value="selectedDate"
            :start="minDateStr"
            @change="onDateSelected"
          >
            <view class="btn-edit" @tap="prepareProductionDatePicker">修改</view>
          </picker>
          <text v-if="canEditDate && postponingOnly" class="date-lock-hint">
            当前订单仍按
            {{ formatMonthDay(formatShanghaiDateOnly(order.targetProductionDate)) }}
            制作；如需往后改期，最早可选 {{ formatMonthDay(minDateStr) }}
          </text>
        </view>

        <view class="info-row">
          <text class="label">预计发货:</text>
          <text class="value">{{
            formatMonthDay(formatDate(effectiveShippingDate)) || '-'
          }}</text>
        </view>
        <view class="info-row">
          <text class="label">配送说明:</text>
          <text class="value">{{ orderDetailDeliveryNote }}</text>
        </view>
        <view v-if="isStockOrder" class="info-row">
          <text class="label">订单规格:</text>
          <text class="value">试吃装（每道 {{ tastingBagsPerRecipe }} 袋 × {{ tastingPackSpecG }}g）</text>
        </view>
        <view v-if="isReshipOrder" class="info-row">
          <text class="label">订单性质:</text>
          <text class="value">免费补发（不收费）</text>
        </view>

        <!-- 拆成多个包裹时逐个列单号（2026-11-07）；正常一单仍是一行；已发货/已完成/售后中均保留物流入口 -->
        <view
          v-if="!order.noShippingRequired && ['SHIPPED', 'COMPLETED', 'AFTERSALE'].includes(order.status) && customerPackages.length > 1"
          class="logistics-inline"
        >
          <view class="logistics-head">
            <text class="logistics-title">分了 {{ customerPackages.length }} 个包裹</text>
            <text class="logistics-status">{{ order.status === 'COMPLETED' ? '已完成' : order.status === 'AFTERSALE' ? '售后中' : '已发出' }}</text>
          </view>
          <view
            v-for="pkg in customerPackages"
            :key="pkg.id"
            class="logistics-row"
          >
            <view class="logistics-pkg">
              <text class="logistics-pkg-label">包裹 {{ pkg.sortOrder }} · {{ getCarrierName(pkg.carrierCode) }}</text>
              <text class="logistics-no">{{ pkg.trackingNumber }}</text>
            </view>
            <view class="logistics-actions">
              <button
                v-if="canUseWechatLogistics"
                class="btn-track-logistics"
                @tap="openWechatLogistics(pkg.trackingNumber)"
              >
                查看物流
              </button>
              <button class="btn-copy-tracking" @tap="copyPackageTracking(pkg.trackingNumber)">
                复制运单号
              </button>
            </view>
          </view>
          <view v-if="order.shippedAt" class="logistics-time">
            发货时间 {{ formatMonthDayTime(order.shippedAt) }}
          </view>
        </view>

        <view
          v-else-if="!order.noShippingRequired && ['SHIPPED', 'COMPLETED', 'AFTERSALE'].includes(order.status) && order.trackingNumber"
          class="logistics-inline"
        >
          <view class="logistics-head">
            <text class="logistics-title">{{
              getCarrierName(order.carrierCode)
            }}</text>
            <text class="logistics-status">{{ order.status === 'COMPLETED' ? '已完成' : order.status === 'AFTERSALE' ? '售后中' : '已发出' }}</text>
          </view>
          <view class="logistics-row">
            <text class="logistics-no">{{ order.trackingNumber }}</text>
            <view class="logistics-actions">
              <button
                v-if="canUseWechatLogistics"
                class="btn-track-logistics"
                @tap="openWechatLogistics(order.trackingNumber)"
              >
                查看物流
              </button>
              <button class="btn-copy-tracking" @tap="copyTrackingNumber">
                复制运单号
              </button>
            </view>
          </view>
          <view v-if="order.shippedAt" class="logistics-time">
            发货时间 {{ formatMonthDayTime(order.shippedAt) }}
          </view>
        </view>
      </view>

      <!-- 服务说明：订单备注已挪到商品下面，配送说明在「收货与配送」，
           售后说明删除；这里只留后台可配的补充文案 -->
      <view
        v-if="customerServiceConfig.orderDetailMerchantNote || customerServiceConfig.welcomeMessage"
        class="section merchant-note-section"
      >
        <view class="section-title">服务说明</view>
        <view class="merchant-note-list">
          <view
            class="merchant-note-item"
            v-if="customerServiceConfig.orderDetailMerchantNote"
          >
            <text class="merchant-note-label">商家补充</text>
            <text class="merchant-note-value">{{
              customerServiceConfig.orderDetailMerchantNote
            }}</text>
          </view>
          <view
            class="merchant-note-item"
            v-if="customerServiceConfig.welcomeMessage"
          >
            <text class="merchant-note-label">客服提示</text>
            <text class="merchant-note-value">{{
              customerServiceConfig.welcomeMessage
            }}</text>
          </view>
        </view>
      </view>

      <view
        v-if="showShippingNotificationOptIn"
        class="section shipping-notification-section"
      >
        <view class="section-title">开启微信发货提醒</view>
        <text class="shipping-notification-copy">
          发货第一时间推送顺丰单号与加热保存说明；即使暂不开启，也会在小程序消息中心收到站内信。
        </text>
        <button
          class="shipping-notification-button"
          @tap="subscribeShippingNotification"
        >
          一键开启微信发货提醒
        </button>
      </view>

      <view v-if="orderRefundStatus" class="section refund-status-section">
        <view class="section-title">退款进度</view>
        <view
          class="refund-status-card"
          :class="{ success: orderRefundStatus.success }"
        >
          <view class="refund-status-header">
            <text class="refund-status-title">{{
              orderRefundStatus.statusText
            }}</text>
            <text class="refund-status-amount"
              >¥{{ formatAmount(orderRefundStatus.amount) }}</text
            >
          </view>
          <text v-if="orderRefundStatus.outRefundNo" class="refund-status-row">
            退款单号：{{ orderRefundStatus.outRefundNo }}
          </text>
          <text v-if="orderRefundStatus.successTime" class="refund-status-row">
            成功时间：{{ formatMonthDayTime(orderRefundStatus.successTime) }}
          </text>
        </view>
      </view>

      <view
        v-if="shouldShowFinancialSummary && hasPendingSettlementAmount"
        class="section settlement-section"
      >
        <view class="section-title">成品调整</view>
        <view class="settlement-card" :class="settlementAdjustmentClass">
          <view class="settlement-header">
            <text class="settlement-title">{{ formatAdjustmentText() }}</text>
          </view>
          <text class="settlement-desc">{{ settlementPlainText }}</text>
          <view
            v-if="orderFinancialSummary?.latestSettlement && settlementDetailExpanded"
            class="settlement-metrics"
          >
            <view class="settlement-metric">
              <text class="metric-label">计划成品</text>
              <text class="metric-value"
                >{{
                  Math.round(
                    orderFinancialSummary.latestSettlement.plannedOutputG,
                  )
                }}g</text
              >
            </view>
            <view class="settlement-metric">
              <text class="metric-label">实际成品</text>
              <text class="metric-value"
                >{{
                  Math.round(
                    orderFinancialSummary.latestSettlement.actualOutputG,
                  )
                }}g</text
              >
            </view>
            <view class="settlement-metric">
              <text class="metric-label">成品缺口</text>
              <text class="metric-value"
                >{{
                  Math.round(orderFinancialSummary.latestSettlement.shortageG)
                }}g</text
              >
            </view>
          </view>
          <view
            v-if="visibleSettlementAdjustments.length > 0"
            class="settlement-adjustments"
          >
            <view
              v-for="adjustment in visibleSettlementAdjustments"
              :key="adjustment.id"
              class="settlement-adjustment-row"
            >
              <view class="adjustment-main">
                <text class="adjustment-reason">{{ adjustment.reason }}</text>
                <text class="adjustment-status">{{
                  getAdjustmentStatusText(adjustment.status)
                }}</text>
              </view>
              <text
                class="adjustment-amount"
                :class="adjustment.amount > 0 ? 'positive' : 'negative'"
              >
                {{ formatSettlementAdjustmentAmount(adjustment.amount, adjustment.status) }}
              </text>
            </view>
          </view>
        </view>
      </view>

      <!-- 待付款状态下的在线支付 -->
      <view
        class="section payment-guide-section"
        v-if="order.status === 'PENDING_PAYMENT'"
      >
        <view class="section-title">订单支付</view>

        <view class="payment-guide-card">
          <view class="guide-header">
            <text class="guide-title">微信支付</text>
          </view>

          <view class="order-amount-info">
            <text class="amount-label">待支付金额</text>
            <text class="amount-value"
              >¥{{ formatAmount(order.amountTotal ?? order.totalAmount) }}</text
            >
          </view>

          <view
            class="payment-deadline-card"
            v-if="order.paymentAutoCloseEnabled"
          >
            <text class="deadline-label">剩余支付时间</text>
            <text class="deadline-value">{{ paymentCountdownText }}</text>
          </view>

          <view class="order-id-copy">
            <text class="order-id-label">订单号:</text>
            <text class="order-id-value">{{ order.orderNo || formatOrderId(order.id) }}</text>
            <button class="btn-copy-order-id" @tap="copyOrderId">
              复制订单号
            </button>
          </view>

          <view class="payment-tip">
            <text class="tip-text"
              >支付完成后订单会自动确认；如状态暂未更新，请稍等片刻或下拉刷新。</text
            >
          </view>
        </view>
      </view>

      <view class="section eat-save-section">
        <view class="section-title">食用与保存</view>
        <view class="storage-grid">
          <view class="storage-card">
            <text class="storage-title">冷冻保存</text>
            <text class="storage-desc">{{
              isStockOrder
                ? `-18℃ 可保存 ${(order as any).tastingPackShelfLifeMonths || 6} 个月。`
                : '-18℃ 可保存 180 天。'
            }}</text>
          </view>
          <view class="storage-card">
            <text class="storage-title">冷藏保存</text>
            <text class="storage-desc"
              >0~4 摄氏度可保存 1~3 天。冷冻转冷藏解冻，建议 24 小时内食用。</text
            >
          </view>
        </view>
        <view class="cooking-card">
          <view class="cooking-head">
            <text class="cooking-title">烹饪方法</text>
            <text class="cooking-warn">必须烹饪后再食用</text>
            <text v-if="cookingWeightG > 0" class="cooking-weight"
              >按每袋 {{ cookingWeightG }}g 计算</text
            >
          </view>
          <template v-if="cookingTimeLabels">
            <view class="cooking-row">
              <text class="cooking-method">蒸</text>
              <text class="cooking-time">{{ cookingTimeLabels.steam }}</text>
              <text class="cooking-desc">无需解冻，直接放入蒸锅</text>
            </view>
            <view class="cooking-row">
              <text class="cooking-method">炖</text>
              <text class="cooking-time">{{ cookingTimeLabels.stew }}</text>
              <text class="cooking-desc">解冻拆袋，加水小火慢炖</text>
            </view>
            <view class="cooking-row">
              <text class="cooking-method">低温慢煮</text>
              <text class="cooking-time">{{
                cookingTimeLabels.sousvide
              }}</text>
              <text class="cooking-desc">无需解冻，温度设置 65℃</text>
            </view>
          </template>
          <view v-else-if="cookingOverLimit" class="cooking-overlimit"
            >每袋超过 600g，不提供固定时间，请按下面的判定标准判断。</view
          >
          <view v-else class="cooking-overlimit"
            >暂未获取到每袋重量，请以包装标签上的烹饪说明为准。</view
          >
          <view class="cooking-judge">{{ cookingTimeJudgement }}</view>
        </view>
      </view>

      <!-- 原料照片（试吃装订单绝不展示备料照片区块） -->
      <view
        class="section production-photos-section"
        v-if="
          !isStockOrder &&
          order.productionPhotos &&
          order.productionPhotos.photos.length > 0
        "
      >
        <view class="section-title-row">
          <view class="section-title-left">
            <text class="section-title-text">原料照片</text>
            <text class="photos-time">{{
              formatMonthDayTime(order.productionPhotos.uploadedAt)
            }}</text>
          </view>
          <button
            v-if="shareToken"
            class="btn-share-photos"
            open-type="share"
            data-share-type="photos"
          >
            分享照片
          </button>
        </view>

        <view class="production-photos">
          <view class="photos-grid">
            <image
              v-for="(photo, idx) in order.productionPhotos.photos"
              :key="idx"
              :src="photo"
              mode="aspectFill"
              class="production-photo-item"
              @tap="previewProductionPhotos(idx)"
            />
          </view>
          <view class="photos-hint">
            <text>员工在制作完成后上传的原料照片，供您验收</text>
          </view>
        </view>
      </view>

      <!--
        售后（2026-10-31）。
        只保留真的能点的动作：退款 / 重做 / 投诉。锁定期的解释和
        重复的客服入口都去掉了——客服入口页面里已经有一个。
      -->
      <view class="section aftersale-section">
        <view class="section-title">售后与客服</view>
        <view v-if="showDamageNote" class="damage-note">{{
          isStockOrder
            ? '收到后，如有化冻、破损、变质，请申请全额退款或联系客服免费补发。'
            : '收到后，如有化冻、破损、变质。请申请全额退款或免费重做。'
        }}</view>
        <view class="aftersale-buttons">
          <button
            v-if="!order.isSelfUse && canApplyRefund(order.status, order.completedAt)"
            class="btn-aftersale"
            @tap="applyAftersaleType('REFUND')"
          >
            <text class="btn-text">申请退款</text>
          </button>
          <button
            v-if="!order.isSelfUse && !isStockOrder && canApplyRemake(order.status, order.completedAt)"
            class="btn-aftersale"
            @tap="applyAftersaleType('REMAKE')"
          >
            <text class="btn-text">申请重做</text>
          </button>
          <CustomerServiceInlineButton
            class="btn-contact"
            label="客服"
            source-type="ORDER"
            :order-id="orderId"
            :order-no="order.orderNo || order.id"
            :title="customerServiceOrderTitle"
            :path="customerServiceOrderPath"
            :image-url="orderCenterCover"
          />
        </view>
      </view>

      <!-- 售后信息（AFTERSALE状态显示） -->
      <view
        class="section aftersale-info-section"
        v-if="order.status === 'AFTERSALE'"
      >
        <view class="section-title">售后信息</view>
        <view class="aftersale-info">
          <view class="info-row">
            <text class="label">售后类型:</text>
            <text class="value">{{
              getAftersaleTypeText(order.aftersaleType)
            }}</text>
          </view>
          <view class="info-row">
            <text class="label">申请时间:</text>
            <text class="value">{{
              formatMonthDayTime(order.aftersaleSince)
            }}</text>
          </view>
          <view class="info-row">
            <text class="label">售后原因:</text>
            <text class="value">{{ order.aftersaleReason }}</text>
          </view>
          <view
            class="aftersale-photos"
            v-if="order.aftersalePhotos && order.aftersalePhotos.length > 0"
          >
            <text class="photos-label">凭证图片:</text>
            <view class="photos-grid">
              <image
                v-for="(img, idx) in order.aftersalePhotos"
                :key="idx"
                :src="img"
                mode="aspectFill"
                class="photo-item"
                @tap="previewAftersaleImage(idx)"
              />
            </view>
          </view>
        </view>
      </view>

    </view>

    <view
      v-if="addressSelectVisible"
      class="address-modal-mask"
      @tap="closeAddressSelect"
      @touchmove.stop.prevent
    >
      <view class="address-modal-panel" @tap.stop>
        <view class="address-modal-header">
          <text class="address-modal-title">选择已有地址</text>
          <text class="address-modal-close" @tap.stop="closeAddressSelect"
            >×</text
          >
        </view>
        <view v-if="addressLoading" class="address-modal-loading"
          >加载中...</view
        >
        <view
          v-else-if="customerAddresses.length === 0"
          class="address-modal-empty"
        >
          <text>该客户暂无地址</text>
          <button
            class="address-action-btn primary"
            @tap.stop="openCreateAddressFormFromSelect"
          >
            录入新地址
          </button>
        </view>
        <view v-else class="address-select-list">
          <view
            v-for="address in customerAddresses"
            :key="address.id"
            class="address-select-item"
            @tap.stop="selectCustomerAddress(address)"
          >
            <view class="address-select-header">
              <text class="address-recipient-name">{{
                address.recipientName
              }}</text>
              <text class="address-recipient-phone">{{
                formatPhoneForOrderStaff(address.phone)
              }}</text>
              <text v-if="address.isDefault" class="address-default-tag"
                >默认</text
              >
            </view>
            <text class="address-select-text"
              >{{ formatRegionText(address.region) }} {{ address.detail }}</text
            >
          </view>
          <button
            class="address-action-btn primary full"
            @tap.stop="openCreateAddressFormFromSelect"
          >
            录入新地址
          </button>
        </view>
      </view>
    </view>

    <view
      v-if="addressFormVisible"
      class="address-modal-mask"
      @tap="closeAddressForm"
      @touchmove.stop.prevent
    >
      <view class="address-modal-panel address-form-panel" @tap.stop>
        <view class="address-modal-header">
          <text class="address-modal-title">{{
            addressFormMode === 'edit' ? '编辑地址' : '录入新地址'
          }}</text>
          <text class="address-modal-close" @tap.stop="closeAddressForm"
            >×</text
          >
        </view>
        <view class="address-form-item">
          <text class="address-form-label">收货人姓名</text>
          <input
            class="address-form-input"
            v-model="addressForm.recipientName"
            placeholder="请输入收货人姓名"
          />
        </view>
        <view class="address-form-item">
          <text class="address-form-label">手机号</text>
          <input
            class="address-form-input"
            v-model="addressForm.phone"
            type="number"
            placeholder="请输入手机号"
          />
        </view>
        <view class="address-form-item">
          <text class="address-form-label">所在地区</text>
          <picker
            mode="region"
            :value="addressRegionValue"
            @change="onAddressRegionChange"
          >
            <view class="address-form-picker">
              <text v-if="addressRegionText">{{ addressRegionText }}</text>
              <text v-else class="address-form-placeholder"
                >请选择省/市/区</text
              >
              <text class="address-picker-arrow">▼</text>
            </view>
          </picker>
        </view>
        <view class="address-form-item">
          <text class="address-form-label">详细地址</text>
          <textarea
            class="address-form-textarea"
            v-model="addressForm.detail"
            placeholder="请输入详细地址"
          />
        </view>
        <view class="address-form-switch-row">
          <text class="address-form-label">设为默认地址</text>
          <view class="compact-switch-wrap">
            <switch
              class="compact-switch"
              color="#1e3a2f"
              :checked="addressForm.isDefault"
              @change="onAddressDefaultChange"
            />
          </view>
        </view>
        <button
          class="address-save-btn"
          :disabled="savingAddress"
          @tap.stop="saveAddressForm"
        >
          {{ savingAddress ? '保存中...' : '保存地址' }}
        </button>
      </view>
    </view>

    <!-- 底部操作按钮 -->
    <!-- Phase 9: Simplified action buttons aligned with e-commerce standards -->
    <!-- Phase 9.1: Added FREEZING and AFTERSALE status actions -->
    <view class="bottom-actions" v-if="order && hasBottomActions">
      <!-- 待付款状态 -->
      <view v-if="order.status === 'PENDING_PAYMENT' && !order.isSelfUse" class="action-buttons">
        <button class="btn-action btn-cancel" @tap="cancelOrder">
          取消订单
        </button>
        <button
          v-if="paymentExpired"
          class="btn-action btn-primary"
          @tap="buyAgain"
        >
          重新下单
        </button>
        <button
          v-else
          class="btn-action btn-primary"
          :disabled="paying || paymentConfirming"
          @tap="payOrder"
        >
          {{
            paymentConfirming
              ? '支付确认中，请勿重复支付'
              : '立即支付'
          }}
        </button>
      </view>

      <!-- 已付款（尚未进入采购）：商业单走一键自助取消并原路退全款 -->
      <view v-else-if="order.status === 'PAID' && !order.isSelfUse" class="action-buttons">
        <button
          class="btn-action btn-secondary"
          :disabled="
            cancellingPaidOrder ||
            Boolean(
              orderRefundStatus &&
                !orderRefundStatus.success &&
                ['PROCESSING', 'PENDING'].includes(orderRefundStatus.status),
            )
          "
          @tap="cancelPaidOrder"
        >
          {{
            cancellingPaidOrder
              ? '取消处理中...'
              : orderRefundStatus &&
                  !orderRefundStatus.success &&
                  ['PROCESSING', 'PENDING'].includes(orderRefundStatus.status)
                ? '退款处理中'
                : '取消订单'
          }}
        </button>
      </view>

      <!-- 已付款（尚未进入采购）的内部自用单：支持直接取消，不涉及微信退款 -->
      <view v-else-if="order.status === 'PAID' && order.isSelfUse" class="action-buttons">
        <button
          class="btn-action btn-secondary"
          :disabled="cancellingPaidOrder"
          @tap="cancelPaidOrder"
        >
          {{ cancellingPaidOrder ? '取消处理中...' : '取消订单' }}
        </button>
      </view>

      <!--
        锁定期（采购中 / 生产中 / 急冻中）：
        已开始为这一单投入，不提供自助取消或退款。
        页面中部的「需要修改或取消？」板块会引导顾客联系客服。
      -->
      <view
        v-else-if="
          order.status === 'PURCHASING' ||
          order.status === 'IN_PRODUCTION' ||
          order.status === 'FREEZING'
        "
        class="action-buttons"
      ></view>

      <!-- 已发货状态 -->
      <view v-else-if="order.status === 'SHIPPED' && !order.isSelfUse" class="action-buttons">
        <button class="btn-action btn-primary" @tap="confirmReceived">
          确认收货
        </button>
      </view>

      <!-- 售后中状态 -->
      <view v-else-if="order.status === 'AFTERSALE'" class="action-buttons">
        <!-- 移除联系客服按钮 -->
      </view>

      <!-- 已完成状态 -->
      <view v-else-if="order.status === 'COMPLETED'" class="action-buttons">
        <button class="btn-action btn-secondary" @tap="buyAgain">
          再次购买
        </button>
      </view>

      <!-- 已取消状态 -->
      <view v-else-if="order.status === 'CANCELLED'" class="action-buttons">
        <button class="btn-action btn-secondary" @tap="buyAgain">
          再次购买
        </button>
      </view>
    </view>
  </view>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted, watch } from 'vue';
import {
  onShareAppMessage,
  onPullDownRefresh,
  onShow,
} from '@dcloudio/uni-app';
import { request, requestSubscriptionMessage } from '../../utils/api';
import {
  importRecipesIntoFreshCart,
  inferFreshCartModeFromOrderItem,
  setSelectedCartDogId,
} from '../../utils/fresh-cart';
import { getLifeStageLabel } from '../../utils/label-mapping';
import {
  bindOrderCustomerAddress as bindExistingOrderAddress,
  createOrderCustomerAddress,
  createWechatPayment,
  getShippingNotificationPreference,
  getAdminOrderDetail,
  getAdminOrderFinancialSummary,
  getOrderFinancialSummary,
  listOrderCustomerAddresses,
  recordShippingNotificationSubscription,
  updateAdminOrderRemark,
  updateOrderCustomerAddress,
  type CustomerOrderFinancialSummary,
  type ShippingNotificationPreference,
  type StaffOrderAddress,
  type WechatPaymentResult,
} from '../../api/orders';
import OrderProgressBar from '../../components/OrderProgressBar.vue';
import OrderProgressSteps from '../../components/OrderProgressSteps.vue';
import { normalizeImageUrl } from '../../utils/config';
import {
  formatShanghaiDateOnly,
  resolveProductionDatePickerState,
} from '../../utils/date';
import { getNutritionStandardLabel } from '../../utils/label-mapping';
import { requestWechatOrderPayment } from '../../utils/wechat-payment';
import { openCustomerServiceChat } from '../../utils/customer-service';
import { trackShareAction, trackTelemetryEvent } from '../../utils/telemetry';
import CustomerServiceInlineButton from '../../components/CustomerServiceInlineButton.vue';
import { buildBuyAgainQueryPairs } from '../../utils/repurchase-config';
import { confirmWechatReceiptBeforeInternalComplete } from '../../utils/wechat-confirm-receipt';
import {
  isWechatOnlinePaymentMethod,
  navigateToWechatLogistics,
} from '../../utils/wechat-logistics';
import {
  getOrderStatusText,
  canApplyRefund,
  canApplyRemake,
  canApplyAftersale,
} from '../../utils/order-aftersale';

interface RecipeSnapshotItem {
  ingredient_id: string;
  name: string;
  ratio: number;
  ingredient_type?: string;
  nutrient_target_key?: string;
  nutrient_target_value?: number;
  properties?: any;
  preparation_methods?: string[];
  sort_order?: number;
  unit_display_label?: string;
}

interface OrderItem {
  id: string;
  dogId?: string;
  dogName?: string;
  dogBreedName?: string;
  dogWeightKg?: number;
  dog?: {
    name?: string;
    breedName?: string;
    weightKg?: number;
    mealsPerDay?: number;
    gender?: 'MALE' | 'FEMALE';
  };
  recipeSnapshot?: {
    id: string;
    version: number;
    name: string;
    series_life_stage?: string;
    series_life_stage_label?: string;
    coverImageUrl?: string | null;
    nutrition_standard: string;
    energy_density_kcal_per_kg: number;
    production_loss_rate: number;
    items: RecipeSnapshotItem[];
  };
  dailyIntakeG?: number;
  quantityG: number;
  packageCount: number;
  packageSpecG: number;
  packagePlan?: Array<{ packageSpecG: number; packageCount: number }>;
  customRequirements?: string | null;
  totalPrice?: number;
}

interface Order {
  id: string;
  orderNo?: string | null;
  customerId?: string; // 添加customerId字段用于权限验证
  type: string;
  status: string;
  isSelfUse?: boolean;
  noShippingRequired?: boolean;
  createdAt: string;
  targetProductionDate?: string | null;
  estimatedShippingDate?: string | null;
  /** 服务端按每袋克重算好的烹饪建议（与生产标签同一份口径） */
  cookingAdvice?: {
    weightPerBagG: number;
    overLimit: boolean;
    steam: string | null;
    stew: string | null;
    sousvide: string | null;
    judgement: string;
  } | null;
  amountTotal?: number;
  totalAmount?: number;
  amountProduct?: number;
  amountShipping?: number;
  adminRemark?: string | null;
  cancellationReason?: string | null;
  items?: OrderItem[];
  addressId?: string | null;
  address?: {
    id?: string;
    recipientName: string;
    phone?: string;
    recipientPhone?: string;
    region?: {
      province?: string;
      city?: string;
      district?: string;
    };
    regionText?: string;
    detail?: string;
    detailAddress?: string;
    isDefault?: boolean;
  };
  customer?: {
    id: string;
    nickname?: string | null;
    phone?: string | null;
    avatarUrl?: string | null;
  } | null;
  trackingNumber?: string;
  carrierCode?: string;
  shippedAt?: string;
  completedAt?: string;
  paymentMethod?: string;
  transactionId?: string;
  paidAt?: string;
  paymentDeadline?: string | null;
  paymentRemainingSeconds?: number | null;
  paymentTimeoutMinutes?: number | null;
  paymentAutoCloseEnabled?: boolean | null;
  refundStatus?: {
    exists?: boolean;
    success: boolean;
    status?: string;
    statusText?: string;
    amount?: number;
    outRefundNo?: string | null;
    refundId?: string | null;
    successTime?: string | null;
  } | null;
  // Phase 9.1: Aftersale fields
  aftersaleType?: string;
  aftersaleSince?: string;
  aftersaleReason?: string;
  aftersalePhotos?: string[];
  /** 本单是哪张原单的免费补发单；普通订单为 null */
  reshipFromOrderId?: string | null;
  // 原料照片
  productionPhotos?: {
    unitId: string;
    photos: string[];
    uploadedAt: string;
  };
  // 定价快照（驼峰式，与后端保持一致）
  pricingBreakdownSnapshot?: {
    ingredientDetails?: Array<{
      ingredientId: string;
      name: string;
      amount: number;
      unit: string;
      type?: string;
    }>;
  };
  /** 实际采购披露：采购完成后后端返回；试吃装/定制单为 null */
  actualProcurement?: ActualProcurement | null;
}

interface ActualProcurementItem {
  ingredientId: string;
  ingredientName: string;
  source: 'ORDER_PURCHASE' | 'FROM_INVENTORY';
  channel: string | null;
  brand?: string | null;
  productName: string | null;
  purchasedAt: string | null;
}

interface ActualProcurement {
  status: 'NOT_STARTED' | 'IN_PROGRESS' | 'COMPLETED';
  completedAt: string | null;
  items: ActualProcurementItem[];
}

interface CustomerServiceConfig {
  enabled: boolean;
  provider: string;
  corpId?: string | null;
  openKfid?: string | null;
  customerServiceUrl?: string | null;
  orderCardTitleTemplate: string;
  orderCardPathTemplate: string;
  welcomeMessage?: string | null;
  orderDetailDeliveryNote?: string | null;
  orderDetailAftersaleNote?: string | null;
  orderDetailMerchantNote?: string | null;
}

const order = ref<Order | null>(null);
const orderId = ref('');
const loadError = ref(false);
const orderFinancialSummary = ref<CustomerOrderFinancialSummary | null>(null);
const customerServiceConfig = ref<CustomerServiceConfig>({
  enabled: false,
  provider: 'WECHAT_CUSTOMER_SERVICE',
  customerServiceUrl: null,
  orderCardTitleTemplate: '订单 {orderNo}',
  orderCardPathTemplate: '/pages/order-detail/index?id={orderId}',
  welcomeMessage: null,
  orderDetailDeliveryNote: null,
  orderDetailAftersaleNote: null,
  orderDetailMerchantNote: null,
});
const paying = ref(false);
const cancellingPaidOrder = ref(false);
// 支付成功后、后端回调确认前的中间态：防止重复支付
const paymentConfirming = ref(false);
const pendingPostCheckoutPaymentConfirm = ref(false);
// 页面是否仍活跃（离开后停止支付确认轮询）
let pageActive = true;
const shippingNotificationPreference =
  ref<ShippingNotificationPreference | null>(null);
const requestingShippingNotification = ref(false);
const paymentRemainingSeconds = ref<number | null>(null);
let paymentTimer: ReturnType<typeof setInterval> | null = null;
let addressModalClosingTimer: ReturnType<typeof setTimeout> | null = null;
const customerAddresses = ref<StaffOrderAddress[]>([]);
const addressSelectVisible = ref(false);
const addressFormVisible = ref(false);
const addressLoading = ref(false);
const savingAddress = ref(false);
const addressModalClosing = ref(false);
const addressFormMode = ref<'create' | 'edit'>('create');
const editingAddressId = ref('');
const addressRegionValue = ref<string[]>([]);
const addressForm = ref({
  recipientName: '',
  phone: '',
  province: '',
  city: '',
  district: '',
  detail: '',
  isDefault: false,
});

// 获取当前用户信息
const userInfo = ref({
  id: '',
  role: '',
});

const isStaffOrAdmin = computed(() => {
  return userInfo.value.role === 'STAFF' || userInfo.value.role === 'ADMIN';
});

const canUseWechatLogistics = computed(() => {
  const current = order.value;
  if (!current) return false;
  if (!isWechatOnlinePaymentMethod(current.paymentMethod)) return false;
  if (!current.transactionId) return false;
  if (current.customerId && userInfo.value.id && current.customerId !== userInfo.value.id) {
    return false;
  }
  return true;
});


/** 有未处理的退款/补款时才值得给顾客看这张卡（2026-10-30） */
const hasPendingSettlementAmount = computed(() => {
  const summary = orderFinancialSummary.value?.adjustmentSummary;
  if (!summary) return false;
  return (
    Number(summary.pendingRefundAmount || 0) > 0 ||
    Number(summary.pendingExtraPaymentAmount || 0) > 0
  );
});

/** 成品调整的人话：少了多少克、退多少钱；补款同理 */
const settlementPlainText = computed(() => {
  const summary = orderFinancialSummary.value;
  if (!summary) return '';
  const refund = Number(summary.adjustmentSummary?.pendingRefundAmount || 0);
  const extra = Number(
    summary.adjustmentSummary?.pendingExtraPaymentAmount || 0,
  );
  const shortageG = Math.round(
    Number(summary.latestSettlement?.shortageG || 0),
  );

  if (refund > 0) {
    return shortageG > 0
      ? `这单成品比计划少了 ${shortageG}g，会退你 ¥${formatAmount(refund)}，原路退回。`
      : `这单会退你 ¥${formatAmount(refund)}，原路退回。`;
  }
  if (extra > 0) {
    return `这单需要补 ¥${formatAmount(extra)}，客服会联系你确认方式。`;
  }
  return '';
});

const settlementDetailExpanded = ref(false);

/**
 * 底部操作栏（2026-10-30）。
 *
 * 锁定期与售后中原来会渲染一条空的白栏，挡内容还看着像坏了；
 * 现在只有真的会出按钮的状态才渲染。
 */
const hasBottomActions = computed(() => {
  const currentOrder = order.value;
  const status = currentOrder?.status;
  if (!status) return false;
  if (currentOrder?.isSelfUse) {
    return ['PAID', 'COMPLETED', 'CANCELLED'].includes(status);
  }
  return [
    'PENDING_PAYMENT',
    'PAID',
    'SHIPPED',
    'COMPLETED',
    'CANCELLED',
  ].includes(status);
});

const paymentExpired = computed(() => {
  return (
    order.value?.status === 'PENDING_PAYMENT' &&
    order.value?.paymentAutoCloseEnabled === true &&
    paymentRemainingSeconds.value !== null &&
    paymentRemainingSeconds.value <= 0
  );
});

const showShippingNotificationOptIn = computed(() => {
  if (isStaffOrAdmin.value || !order.value || !shippingNotificationPreference.value) {
    return false;
  }
  return (
    shippingNotificationPreference.value.canPrompt &&
    shippingNotificationPreference.value.subscriptionStatus !== 'ACCEPTED' &&
    ['PAID', 'PURCHASING', 'IN_PRODUCTION', 'FREEZING'].includes(order.value.status)
  );
});

const paymentCountdownText = computed(() => {
  if (paymentRemainingSeconds.value === null) {
    return '不限时';
  }

  if (paymentRemainingSeconds.value <= 0) {
    return '已超时';
  }

  const minutes = Math.floor(paymentRemainingSeconds.value / 60);
  const seconds = paymentRemainingSeconds.value % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
});

const customerServiceOrderTitle = computed(() => {
  const orderNo = order.value?.orderNo || (order.value?.id ? formatOrderId(order.value.id) : '');
  const status = order.value ? getStatusText(order.value) : '';
  return `【鲜食订单】#${orderNo}${status ? ` · ${status}` : ''}`;
});

const customerServiceOrderPath = computed(() => {
  return customerServiceConfig.value.orderCardPathTemplate
    .split('{orderId}')
    .join(order.value?.id || orderId.value)
    .split('{orderNo}')
    .join(order.value?.orderNo || (order.value?.id ? formatOrderId(order.value.id) : ''));
});

function syncPaymentTimer() {
  if (paymentTimer) {
    clearInterval(paymentTimer);
    paymentTimer = null;
  }

  if (!order.value || order.value.status !== 'PENDING_PAYMENT') {
    paymentRemainingSeconds.value = null;
    return;
  }

  if (!order.value.paymentAutoCloseEnabled) {
    paymentRemainingSeconds.value = null;
    return;
  }

  const computeRemaining = () => {
    if (order.value?.paymentDeadline) {
      return Math.max(
        0,
        Math.floor(
          (new Date(order.value.paymentDeadline).getTime() - Date.now()) / 1000,
        ),
      );
    }

    return Math.max(0, Number(order.value?.paymentRemainingSeconds ?? 0));
  };

  paymentRemainingSeconds.value = computeRemaining();
  paymentTimer = setInterval(() => {
    paymentRemainingSeconds.value = Math.max(
      0,
      (paymentRemainingSeconds.value ?? 0) - 1,
    );
    if (paymentRemainingSeconds.value <= 0 && paymentTimer) {
      clearInterval(paymentTimer);
      paymentTimer = null;
    }
  }, 1000);
}


const addressRegionText = computed(() => {
  return [
    addressForm.value.province,
    addressForm.value.city,
    addressForm.value.district,
  ]
    .filter(Boolean)
    .join(' ');
});

const shouldShowFinancialSummary = computed(() => {
  return orderFinancialSummary.value?.settlementStatus === 'SETTLED';
});

const orderRefundStatus = computed(() => {
  return order.value?.refundStatus || orderFinancialSummary.value?.refundStatus || null;
});

const visibleSettlementAdjustments = computed(() => {
  return orderFinancialSummary.value?.adjustments || [];
});

const displayAdjustmentAmount = computed(() => {
  const adjustmentSummary = orderFinancialSummary.value?.adjustmentSummary;
  if (adjustmentSummary) {
    return adjustmentSummary.pendingExtraPaymentAmount - adjustmentSummary.pendingRefundAmount;
  }
  return orderFinancialSummary.value?.shortageAdjustmentAmount || 0;
});

const settlementAdjustmentClass = computed(() => {
  const amount = displayAdjustmentAmount.value;
  if (amount < 0) return 'refund';
  if (amount > 0) return 'extra-payment';
  return 'balanced';
});

const settlementDescription = computed(() => {
  const adjustmentSummary = orderFinancialSummary.value?.adjustmentSummary;
  if (adjustmentSummary?.pendingRefundAmount) {
    return '本次生产存在成品缺口，客服会联系您确认退差价或抵扣方式。';
  }
  if (adjustmentSummary?.pendingExtraPaymentAmount) {
    return '本次生产结算后需要补收差价，客服会联系您确认补款方式。';
  }
  return '本次生产已完成结算，无需补收或退差价。';
});

function shouldFetchOrderFinancialSummary(status?: string | null): boolean {
  // 已取消/已退款订单也要拉取退款汇总，展示退款进度
  return ['IN_PRODUCTION', 'FREEZING', 'SHIPPED', 'COMPLETED', 'AFTERSALE', 'CANCELLED'].includes(status);
}

// ===== 实际采购披露（2026-11-02）=====
// 后端在采购完成后返回；试吃装/定制单为 null。
const actualProcurement = computed(() => order.value?.actualProcurement ?? null)

const procurementDisclosureMap = computed(() => {
  const map = new Map<string, ActualProcurementItem>()
  for (const item of actualProcurement.value?.items || []) {
    if (item?.ingredientId) {
      map.set(item.ingredientId, item)
    }
  }
  return map
})

function getProcurementDisclosure(
  ingredient: RecipeSnapshotItem,
): ActualProcurementItem | null {
  const ingredientId = ingredient?.ingredient_id
  if (!ingredientId) return null
  return procurementDisclosureMap.value.get(ingredientId) || null
}

function isSupplementIngredient(ingredient: RecipeSnapshotItem): boolean {
  return (
    String((ingredient as any)?.ingredient_type || '').toUpperCase() ===
    'SUPPLEMENT'
  )
}

function formatMonthDayTime(value?: string | null): string {
  if (!value) return '-'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '-'
  const month = date.getMonth() + 1
  const day = date.getDate()
  const hour = String(date.getHours()).padStart(2, '0')
  const minute = String(date.getMinutes()).padStart(2, '0')
  return `${month}月${day}日 ${hour}:${minute}`
}

/** 摘要条上的采购状态：只出现一次，不再和绿色状态框重复 */
const procurementBadgeText = computed(() => {
  const data = actualProcurement.value
  if (!data) return ''
  if (data.status === 'COMPLETED') return '✓ 采购已完成'
  if (data.status === 'IN_PROGRESS') return '采购中'
  return ''
})

const procurementStatusText = computed(() => {
  const data = actualProcurement.value
  if (!data) return ''
  if (data.status === 'COMPLETED') {
    const date = data.completedAt ? formatMonthDay(data.completedAt) : ''
    return date
      ? `已于 ${date} 完成采购 · 渠道和商品以采购记录为准`
      : '已完成采购 · 渠道和商品以采购记录为准'
  }
  if (data.status === 'IN_PROGRESS') {
    return '采购进行中，已完成的原料会陆续显示实际采购信息'
  }
  return '采购完成后，这里会显示每种原料的实际采购渠道和采购产品。'
})

// 原料清单展开状态（只有一层：收起 / 全部展开）
const expandedIngredients = ref<Record<string, boolean>>({});

function allIngredientItems(item: OrderItem): RecipeSnapshotItem[] {
  return item.recipeSnapshot?.items ?? [];
}

function foodIngredientCount(item: OrderItem): number {
  return allIngredientItems(item).filter(
    (ingredient) => !isSupplementIngredient(ingredient),
  ).length;
}

function supplementIngredientCount(item: OrderItem): number {
  return allIngredientItems(item).filter((ingredient) =>
    isSupplementIngredient(ingredient),
  ).length;
}

function sortedFoodIngredients(item: OrderItem): RecipeSnapshotItem[] {
  return allIngredientItems(item)
    .filter((ingredient) => !isSupplementIngredient(ingredient))
    .slice()
    .sort((a, b) => (b.ratio || 0) - (a.ratio || 0));
}

/**
 * 展开后一次给出全部原料（2026-11-09）。
 *
 * 原来有两层折叠：整块可以收起，里面又只露前 5 个。两个入口分不清谁控制谁，
 * 顾客看到的是“清单停下来、却不知道还有多少”。现在只有一层：
 * 收起时是一条摘要，展开就是全部食材 + 补剂。
 */
function foodIngredients(item: OrderItem): RecipeSnapshotItem[] {
  return sortedFoodIngredients(item);
}

function supplementIngredients(item: OrderItem): RecipeSnapshotItem[] {
  return allIngredientItems(item).filter((ingredient) =>
    isSupplementIngredient(ingredient),
  );
}

function ingredientAmountText(
  ingredient: RecipeSnapshotItem,
  item: OrderItem,
): string {
  if (isSupplementIngredient(ingredient)) {
    const amount = getSupplementActualAmount(ingredient);
    const unit = ingredient.unit_display_label || 'g';
    return amount > 0 ? `${amount}${unit}` : '';
  }
  const grams = Math.round(item.quantityG * ((ingredient.ratio || 0) / 100));
  return `${grams}g`;
}

// 原料类型映射
const ingredientTypeMap: Record<string, string> = {
  FOOD: '食材',
  VEGETABLE: '食材',
  SUPPLEMENT: '补剂',
  PACKAGING: '包装',
};

// 按狗狗分组
/**
 * 试吃装（现货）订单。
 *
 * 它与鲜食订单的展示差异：不绑狗狗、没有每日饭量、没有原料清单，
 * 但要列出"这一套包含哪几道菜"——那才是顾客想知道的内容。
 */
const isStockOrder = computed(() => order.value?.type === 'TASTING_PACK');

const canPickTastingDishes = computed(() => {
  const status = order.value?.status || '';
  return [
    'PAID',
    'PURCHASING',
    'IN_PRODUCTION',
    'FREEZING',
    'SHIPPED',
    'COMPLETED',
    'AFTERSALE',
  ].includes(status);
});

const tastingBagsPerRecipe = computed(() => {
  const snap = (order.value?.items?.[0]?.recipeSnapshot ?? {}) as Record<string, any>;
  return Math.max(1, Number(snap.bagsPerRecipe) || 1);
});

const tastingPackSpecG = computed(() => {
  const snap = (order.value?.items?.[0]?.recipeSnapshot ?? {}) as Record<string, any>;
  return Math.max(1, Number(snap.packSpecG) || Number(order.value?.items?.[0]?.packageSpecG) || 100);
});

const tastingOrderSets = computed(() => {
  const item = order.value?.items?.[0];
  if (!item) return 1;
  const snap = (item.recipeSnapshot ?? {}) as Record<string, any>;
  const dishesCount = stockDishes.value.length || (Array.isArray(snap.dishes) ? snap.dishes.length : 0);
  const perSet = Math.max(1, dishesCount * tastingBagsPerRecipe.value);
  return dishesCount > 0 ? Math.max(1, Math.round((Number(item.packageCount) || 0) / perSet)) : 1;
});

/** 客服补发的 0 元补寄单：不收运费、不重复收费，展示时要说明白 */
const isReshipOrder = computed(() => !!order.value?.reshipFromOrderId);

const stockDishes = computed<
  Array<{
    recipeId: string;
    name: string;
    coverImageUrl?: string | null;
    mainIngredientsSummary?: string | null;
    isAvailable?: boolean;
  }>
>(() => {
  const enriched = (order.value as any)?.tastingPackDishes;
  if (Array.isArray(enriched) && enriched.length > 0) {
    return enriched;
  }
  const dishes = (order.value?.items?.[0]?.recipeSnapshot as any)?.dishes;
  return Array.isArray(dishes) ? dishes : [];
});

const selectedTastingRecipeIds = ref<string[]>([]);

const selectedTastingDishes = computed(() =>
  stockDishes.value.filter(
    (d) =>
      d.isAvailable !== false &&
      selectedTastingRecipeIds.value.includes(d.recipeId),
  ),
);

function isTastingDishSelected(recipeId: string): boolean {
  return selectedTastingRecipeIds.value.includes(recipeId);
}

function toggleTastingDish(dish: { recipeId: string; isAvailable?: boolean }) {
  if (dish.isAvailable === false) {
    uni.showToast({ title: '该食谱已下架，暂不可选', icon: 'none' });
    return;
  }
  const idx = selectedTastingRecipeIds.value.indexOf(dish.recipeId);
  if (idx >= 0) {
    selectedTastingRecipeIds.value.splice(idx, 1);
  } else {
    selectedTastingRecipeIds.value.push(dish.recipeId);
  }
}

function bookSingleTastingDish(dish: { recipeId: string; isAvailable?: boolean }) {
  if (dish.isAvailable === false) {
    uni.showToast({ title: '该食谱已下架', icon: 'none' });
    return;
  }
  trackTelemetryEvent({
    eventType: 'FUNNEL_STEP',
    eventName: 'tasting_upgrade_fresh',
    funnelKey: 'me_fulfillment',
    orderId: orderId.value || null,
    properties: { mode: 'single', recipeId: dish.recipeId },
  });
  uni.navigateTo({
    url: `/pages/recipe-order/index?id=${encodeURIComponent(dish.recipeId)}`,
  });
}

function bookSelectedTastingDishes() {
  const picked = selectedTastingDishes.value;
  if (picked.length === 0) return;
  trackTelemetryEvent({
    eventType: 'FUNNEL_STEP',
    eventName: 'tasting_upgrade_fresh',
    funnelKey: 'me_fulfillment',
    orderId: orderId.value || null,
    properties: { pickedCount: picked.length },
  });
  if (picked.length === 1) {
    uni.navigateTo({
      url: `/pages/recipe-order/index?id=${encodeURIComponent(picked[0].recipeId)}`,
    });
    return;
  }
  importRecipesIntoFreshCart(
    picked.map((d) => ({
      recipeId: d.recipeId,
      baseRecipeId: d.recipeId,
      name: d.name || '鲜食食谱',
      coverImageUrl: d.coverImageUrl || null,
      mode: 'cycle',
      cycleDays: 7,
      packagePlan: [],
    })),
  );
  uni.navigateTo({
    url: '/pages/fresh-cart/index',
  });
}

function goCustomWithSelectedDishes() {
  const picked = selectedTastingDishes.value;
  if (picked.length === 0) return;
  trackTelemetryEvent({
    eventType: 'FUNNEL_STEP',
    eventName: 'tasting_upgrade_custom',
    funnelKey: 'me_fulfillment',
    orderId: orderId.value || null,
    properties: { pickedCount: picked.length },
  });
  const names = picked.map((d) => d.name).filter(Boolean);
  uni.setStorageSync('tasting_pack_custom_handoff', {
    recipeNames: names,
    createdAt: Date.now(),
  });
  uni.navigateTo({
    url: '/pages/custom-recipe/index',
  });
}

const stockPackCode = computed(
  () => (order.value?.items?.[0]?.recipeSnapshot as any)?.tastingPackCode || '',
);
const groupedItems = computed(() => {
  if (!order.value?.items) return [];

  const groups = new Map();

  order.value.items.forEach((item: any) => {
    const dogId = item.dogId || 'unknown';
    if (!groups.has(dogId)) {
      groups.set(dogId, {
        dogId,
        dogName: item.dog?.name || item.dogName || '未知狗狗',
        dogBreedName: item.dog?.breedName || item.dogBreedName || '',
        dogWeightKg: item.dog?.weightKg || item.dogWeightKg || 0,
        dogGender: item.dog?.gender || 'MALE',
        items: [],
      });
    }
    groups.get(dogId).items.push(item);
  });

  return Array.from(groups.values());
});

/**
 * 商品行上的「生命阶段版本名」。
 *
 * ⚠️ 必须定义在脚本顶层（2026-11-02 修）：它曾经被误粘贴进
 * `orderCenterTitle` 这个 computed 的函数体里，模板 `v-if="recipeVersionLabel(item)"`
 * 一求值就抛 `recipeVersionLabel is not a function`，
 * 整页重渲染失败 —— 顾客点进「鲜食订单详情」就是一片空白。
 * 回归守卫见 src/template-bindings.regression.spec.ts（只认顶层绑定）。
 */
function recipeVersionLabel(item: any): string {
  const snapshot = item?.recipeSnapshot
  if (!snapshot) return ''
  // 2026-11-02：以前端映射为准，后端旧标签只作兜底
  const stage = snapshot.series_life_stage
  return stage ? getLifeStageLabel(stage) : snapshot.series_life_stage_label || ''
}

const orderCenterTitle = computed(() => {
  const firstName = order.value?.items?.[0]?.recipeSnapshot?.name?.trim();
  if (!firstName) return 'Setar赛文的食堂 鲜食订单';
  const itemCount = order.value?.items?.length || 1;
  return itemCount > 1 ? `${firstName}等${itemCount}件` : firstName;
});

const orderCenterCover = computed(() => {
  const raw = order.value?.items?.[0]?.recipeSnapshot?.coverImageUrl;
  return raw ? normalizeImageUrl(raw) : '';
});

const totalPackageCount = computed(() => {
  return (order.value?.items || []).reduce((sum, item) => {
    return sum + Math.max(0, Number(item.packageCount || 0));
  }, 0);
});

const totalQuantityKg = computed(() => {
  const grams = (order.value?.items || []).reduce((sum, item) => {
    return sum + Math.max(0, Number(item.quantityG || 0));
  }, 0);
  return grams > 0 ? Number((grams / 1000).toFixed(1)) : 0;
});

const orderCenterDescription = computed(() => {
  const parts = [
    `${order.value?.items?.length || 0}件商品`,
    totalPackageCount.value > 0 ? `${totalPackageCount.value}袋` : '',
    totalQuantityKg.value > 0 ? `约${totalQuantityKg.value}kg` : '',
  ].filter(Boolean);
  return parts.join(' · ') || '宠物鲜食定制商品';
});

/** 「11月2日」这种顾客读得出来的日期 */
function formatMonthDay(value?: string | null): string {
  if (!value) return '';
  // 纯日期串（YYYY-MM-DD）直接取字段：new Date 会按 UTC 解析，非东八区会差一天
  const dateOnly = String(value).match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (dateOnly) {
    return `${Number(dateOnly[2])}月${Number(dateOnly[3])}日`;
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return `${date.getMonth() + 1}月${date.getDate()}日`;
}

/**
 * 首屏那一行"什么时候到"（2026-10-30）。
 *
 * 没排产说"等待排期"，不要拼出"预计 —— 月 —— 日"；
 * 已完成/已取消不占这一行。
 */
/**
 * 预计发货日（2026-10-31）。
 *
 * 顾客接口会返回 estimatedShippingDate，但管理员/员工走的是
 * /admin/orders/:id，那个接口没有这个字段——于是老板在后台视角
 * 看到的是"-"。这里按同一条规则（制作日 + 1 天）兜底，两边一致。
 */
const effectiveShippingDate = computed(() => {
  const current = order.value;
  if (!current) return null;
  if (current.estimatedShippingDate) return current.estimatedShippingDate;
  if (!current.targetProductionDate) return null;
  const date = new Date(current.targetProductionDate);
  if (Number.isNaN(date.getTime())) return null;
  date.setDate(date.getDate() + 1);
  return date.toISOString();
});

/** 货损提醒只在可能发生货损的阶段显示 */
const showDamageNote = computed(() =>
  ['SHIPPED', 'COMPLETED'].includes(String(order.value?.status || '')),
);

/**
 * 烹饪建议由服务端给（backend/src/application/cooking/cooking-time.ts）。
 * 页面不再自己维护时间表：标签和页面共用同一份口径，改一处两边同步。
 */
const cookingAdvice = computed(() => order.value?.cookingAdvice ?? null);

const cookingWeightG = computed(() =>
  Number(cookingAdvice.value?.weightPerBagG ?? 0),
);

const cookingTimeLabels = computed(() => {
  const advice = cookingAdvice.value;
  if (!advice || advice.overLimit || !advice.steam) {
    return null;
  }
  return {
    steam: advice.steam,
    stew: advice.stew || advice.steam,
    sousvide: advice.sousvide || '',
  };
});

/** 超重：只给判定标准，不给固定时间 */
const cookingOverLimit = computed(() => Boolean(cookingAdvice.value?.overLimit));

const cookingTimeJudgement = computed(
  () => cookingAdvice.value?.judgement || '',
);

const heroEtaText = computed(() => {
  const current = order.value;
  if (!current) return '';
  if (
    current.status === 'COMPLETED' ||
    current.status === 'CANCELLED' ||
    current.status === 'AFTERSALE'
  ) {
    return '';
  }
  if (current.status === 'PENDING_PAYMENT') {
    return isStockOrder.value ? '付款后安排发货' : '付款后开始制作';
  }
  if (current.status === 'SHIPPED') return '已发出，等待签收';
  const day = formatMonthDay(effectiveShippingDate.value);
  return day ? `预计 ${day} 发出` : isStockOrder.value ? '等待安排发货' : '等待排期';
});



const fullAddressText = computed(() => {
  if (!order.value?.address) return '暂未录入收货地址';
  return [
    getOrderAddressRegionText(order.value.address),
    getOrderAddressDetail(order.value.address),
  ]
    .filter(Boolean)
    .join(' ');
});

const customerRequirementText = computed(() => {
  const requirements = (order.value?.items || [])
    .map((item) => item.customRequirements?.trim())
    .filter(Boolean);

  if (requirements.length > 0) {
    return requirements.join('；');
  }

  return '';
});

const orderDetailDeliveryNote = computed(() => {
  return (
    customerServiceConfig.value.orderDetailDeliveryNote ||
    '默认顺丰冷链/特快配送，制作完成急冻后发出。'
  );
});


// 判断是否有编辑权限（订单所有者或管理员，不包括员工）
const canEditOrder = computed(() => {
  if (!order.value || !userInfo.value.id) {
    console.log('[Order Detail] canEditOrder: false - missing data', {
      hasOrder: !!order.value,
      hasUserId: !!userInfo.value.id,
    });
    return false;
  }

  // 员工（STAFF）不能编辑
  if (userInfo.value.role === 'STAFF') {
    console.log('[Order Detail] canEditOrder: false - user is STAFF');
    return false;
  }

  // 管理员可以编辑任何订单
  const isAdmin = userInfo.value.role === 'ADMIN';
  if (isAdmin) {
    console.log('[Order Detail] canEditOrder: true - user is ADMIN');
    return true;
  }

  // 普通用户：检查是否是订单所有者
  const orderData = order.value as any;
  const isOwner = orderData.customerId === userInfo.value.id;

  console.log('[Order Detail] canEditOrder:', {
    isOwner,
    isAdmin,
    orderCustomerId: orderData.customerId,
    userId: userInfo.value.id,
  });

  return isOwner;
});

// 判断是否可以修改地址（状态 < SHIPPED）
const canEditAddress = computed(() => {
  if (!order.value) return false;
  const editableStatuses = [
    'INIT',
    'PENDING_PAYMENT',
    'PAID',
    'PURCHASING',
    'IN_PRODUCTION',
    'FREEZING',
  ];
  if (!editableStatuses.includes(order.value.status)) return false;
  return isStaffOrAdmin.value || canEditOrder.value;
});

// 判断是否可以修改日期（状态 < PURCHASING）
const canEditDate = computed(() => {
  if (!order.value || !canEditOrder.value) return false;
  const editableStatuses = ['INIT', 'PENDING_PAYMENT', 'PAID'];
  return editableStatuses.includes(order.value.status);
});

// 日期选择器状态
const selectedDate = ref('');
const minDateStr = ref('');
// 原制作日已经不可选、只能往后改（例如今天制作的订单在 6 点后打开）
const postponingOnly = ref(false);

// 监控计算属性的变化
watch(
  [canEditOrder, canEditAddress, canEditDate],
  ([canEdit, canAddr, canDate]) => {
    console.log('[Order Detail] Edit permissions:', {
      canEditOrder: canEdit,
      canEditAddress: canAddr,
      canEditDate: canDate,
      orderStatus: order.value?.status,
      userInfo: userInfo.value,
    });
  },
);

// 切换原料清单展开/收起
function toggleIngredients(itemId: string) {
  expandedIngredients.value[itemId] =
    !isIngredientSectionOpen(itemId);
}

/**
 * 原料清单默认收起（2026-11-09 老板确认）。
 *
 * 原来默认展开，15 种原料把首屏撑满，备注和配送要滚很久才看得到；
 * 现在首屏只留一条摘要，点一下才展开全部。
 */
function isIngredientSectionOpen(itemId: string): boolean {
  return expandedIngredients.value[itemId] === true;
}

// 获取补剂的实际用量（从pricingBreakdownSnapshot）
// 使用netAmount（不含损耗）而不是amount（含损耗）
function getSupplementActualAmount(ingredient: RecipeSnapshotItem): number {
  if (!order.value?.pricingBreakdownSnapshot?.ingredientDetails) {
    return 0;
  }

  const ingredientDetails =
    order.value.pricingBreakdownSnapshot.ingredientDetails;
  const detail = ingredientDetails.find(
    (d: any) => d.ingredientId === ingredient.ingredient_id,
  );

  if (detail) {
    // 使用netAmount（净需求，不含制作损耗）
    const amount =
      detail.netAmount !== undefined ? detail.netAmount : detail.amount;
    // 根据单位决定保留小数位数
    if (detail.unit === '片' || detail.unit === '粒') {
      return Math.round(amount * 100) / 100; // 保留两位小数
    } else if (detail.unit === 'kg') {
      // kg转换为g
      return Math.round(amount * 1000);
    } else {
      return Math.round(amount * 10) / 10; // 保留一位小数
    }
  }

  return 0;
}

// 长按查看原料详情
function showIngredientDetail(ingredient: RecipeSnapshotItem, item: OrderItem) {
  const isSupplement = ingredient.ingredient_type === 'SUPPLEMENT';
  const typeName =
    ingredientTypeMap[ingredient.ingredient_type || ''] || '其他';

  let content = `类型：${typeName}\n`;

  if (isSupplement) {
    const actualAmount = getSupplementActualAmount(ingredient);
    const unit = ingredient.unit_display_label || 'g';
    content += `实际用量：${actualAmount}${unit}\n`;
  } else {
    const ratio = Math.round(ingredient.ratio);
    const actualAmountG = Math.round(item.quantityG * (ingredient.ratio / 100));
    content += `比例：${ratio}%\n`;
    content += `实际用量：${actualAmountG}g\n`;
  }

  const disclosure = getProcurementDisclosure(ingredient);
  if (disclosure) {
    // 补剂不是本单采购：有历史采购记录就按记录说，没有就按商品档案说
    if (isSupplementIngredient(ingredient)) {
      content += disclosure.purchasedAt
        ? '来源：库存商品（最近一次采购）\n'
        : '来源：库存商品（按商品档案展示）\n';
    } else {
      content += `来源：${
        disclosure.source === 'FROM_INVENTORY' ? '来自库存' : '本单采购'
      }\n`;
    }
    if (disclosure.channel) content += `渠道：${disclosure.channel}\n`;
    if (disclosure.brand) content += `品牌：${disclosure.brand}\n`;
    if (disclosure.productName) content += `商品：${disclosure.productName}\n`;
  }

  uni.showModal({
    title: ingredient.name,
    content: content.trim(),
    showCancel: false,
    confirmText: '关闭',
  });
}

onMounted(async () => {
  // 注册地址选择监听（仅一次；onUnmounted 时移除，避免重复注册导致多笔订单地址串改）
  uni.$on('address-selected', handleAddressSelected);

  const pages = getCurrentPages();
  const currentPage = pages[pages.length - 1] as any;
  orderId.value = currentPage.options?.id || currentPage.options?.orderId || '';
  pendingPostCheckoutPaymentConfirm.value =
    currentPage.options?.paymentSuccess === '1';

  // 获取用户信息 - 使用正确的存储key 'user'（与TabBar一致）
  try {
    // 尝试从 'user' key 读取（TabBar使用的key）
    let user = uni.getStorageSync('user') || '{}';
    console.log('[Order Detail] Raw user from storage:', user);

    // 如果 'user' key 为空，尝试 'userInfo' key
    if (user === '{}' || user === '' || !user) {
      user = uni.getStorageSync('userInfo') || '{}';
      console.log('[Order Detail] Trying userInfo key:', user);
    }

    // 处理存储的数据：可能是对象或JSON字符串
    let userData;
    if (typeof user === 'string') {
      userData = JSON.parse(user);
    } else {
      userData = user;
    }
    console.log('[Order Detail] Parsed userData:', userData);

    // 尝试多个可能的字段名
    const userId =
      userData.id ||
      userData.userId ||
      userData.customerId ||
      userData.user?.id ||
      '';
    const userRole = userData.role || userData.user?.role || 'CUSTOMER';

    userInfo.value = {
      id: userId,
      role: userRole,
    };
    console.log('[Order Detail] User info loaded:', userInfo.value);

    // 如果还是没有用户ID，尝试从 API 获取
    if (!userId) {
      console.log('[Order Detail] No user ID in storage, fetching from API');
      loadUserInfoFromApi();
    }
  } catch (err) {
    console.error('Failed to load userInfo:', err);
    // 如果解析失败，尝试从 API 获取
    loadUserInfoFromApi();
  }

  if (orderId.value) {
    loadOrderDetail();
    loadCustomerServiceConfig();
  }
});

// 从后台切回来时可能已经过了早上 6 点，重新收紧可选日期
onShow(() => {
  if (order.value) {
    syncProductionDatePicker(order.value.targetProductionDate ?? null);
  }
});

onUnmounted(() => {
  pageActive = false;
  uni.$off('address-selected', handleAddressSelected);
  if (paymentTimer) {
    clearInterval(paymentTimer);
    paymentTimer = null;
  }
  if (addressModalClosingTimer) {
    clearTimeout(addressModalClosingTimer);
    addressModalClosingTimer = null;
  }
});

async function loadUserInfoFromApi() {
  try {
    const res = await request({
      url: '/users/me',
      method: 'GET',
    });

    if (res.code === 0 && res.data) {
      userInfo.value = {
        id: res.data.id || res.data.userId || res.data.customerId || '',
        role: res.data.role || 'CUSTOMER',
      };
      console.log('[Order Detail] User info loaded from API:', userInfo.value);

      // 保存到两个key，确保兼容性；user 保持对象格式，避免 TabBar 角色判断失效
      uni.setStorageSync('user', res.data);
      uni.setStorageSync('userInfo', res.data);

      if (orderId.value) {
        await loadOrderDetail();
      }
    }
  } catch (error) {
    console.error('[Order Detail] Failed to load user info from API:', error);
  }
}

async function fetchOrderDetailResponse() {
  if (isStaffOrAdmin.value) {
    try {
      const adminRes = await getAdminOrderDetail(orderId.value);
      if (adminRes.code === 0 && adminRes.data) {
        return adminRes;
      }
      console.warn(
        '[Order Detail] Admin detail unavailable, falling back:',
        adminRes,
      );
    } catch (error) {
      console.warn(
        '[Order Detail] Admin detail request failed, fallback to customer detail:',
        error,
      );
    }
  }

  return request({
    url: `/orders/${orderId.value}`,
    method: 'GET',
  });
}

async function loadOrderDetail(quiet = false) {
  try {
    if (!quiet) {
      uni.showLoading({ title: '加载中...' });
    }

    const res = await fetchOrderDetailResponse();

    if (res.code === 0 && res.data) {
      loadError.value = false;
      order.value = res.data;
      orderId.value = res.data.id || orderId.value;
      void loadCustomerPackages();
      syncPaymentTimer();
      console.log('[Order Detail] Order loaded:', {
        id: order.value.id,
        status: order.value.status,
        customerId: order.value.customerId,
        targetProductionDate: order.value.targetProductionDate,
        adminRemark: order.value.adminRemark,
      });
      console.log('[Order Detail] Can edit address:', canEditAddress.value);
      console.log('[Order Detail] Can edit date:', canEditDate.value);

      // 预获取分享照片的 token
      prefetchShareToken();
      prefetchSharePhotoImage();
      fetchOrderFinancialSummary();

      if (pendingPostCheckoutPaymentConfirm.value) {
        pendingPostCheckoutPaymentConfirm.value = false;
        if (isPaymentSettled()) {
          await maybePromptShippingNotificationAfterPayment();
        } else {
          fetchShippingNotificationPreference();
          paymentConfirming.value = true;
          pollPaymentConfirmation(1);
        }
      } else {
        fetchShippingNotificationPreference();
      }
    }
  } catch (error) {
    console.error('Load order detail error:', error);
    loadError.value = true;
  } finally {
    if (!quiet) {
      uni.hideLoading();
    }
  }
}

function retryLoadOrder() {
  loadOrderDetail();
}

function goBackToList() {
  const pages = getCurrentPages();
  if (pages.length > 1) {
    uni.navigateBack();
  } else {
    uni.reLaunch({ url: '/pages/orders-list/index' });
  }
}

async function fetchOrderFinancialSummary() {
  if (!orderId.value) return;
  if (!shouldFetchOrderFinancialSummary(order.value?.status)) {
    orderFinancialSummary.value = null;
    return;
  }

  try {
    const res = isStaffOrAdmin.value
      ? await getAdminOrderFinancialSummary(orderId.value)
      : await getOrderFinancialSummary(orderId.value);
    orderFinancialSummary.value = res.code === 0 && res.data ? res.data : null;
  } catch (error) {
    console.warn('[Order Detail] Failed to load financial summary:', error);
    orderFinancialSummary.value = null;
  }
}

async function fetchShippingNotificationPreference() {
  if (!orderId.value || isStaffOrAdmin.value) {
    shippingNotificationPreference.value = null;
    return;
  }

  try {
    const res = await getShippingNotificationPreference(orderId.value);
    shippingNotificationPreference.value = res.code === 0 && res.data ? res.data : null;
  } catch (error) {
    console.warn('[Order Detail] Load shipping notification preference failed:', error);
    shippingNotificationPreference.value = null;
  }
}

async function maybePromptShippingNotificationAfterPayment() {
  // 2026-12-28：支付前已在结账页点击瞬间同步唤起微信订阅，不再在支付后弹二次确认窗；
  // 仅刷新订阅状态，未订阅或线下收款单会在页面内展示「一键开启微信发货提醒」卡片供直接点击。
  await fetchShippingNotificationPreference();
}

async function subscribeShippingNotification() {
  const preference = shippingNotificationPreference.value;
  if (!preference?.templateId || requestingShippingNotification.value) {
    if (!preference?.templateId) {
      uni.showToast({ title: '发货通知暂未配置', icon: 'none' });
    }
    return;
  }

  requestingShippingNotification.value = true;
  try {
    const accepted = await requestSubscriptionMessage(preference.templateId);
    await recordShippingNotificationSubscription(
      orderId.value,
      accepted ? 'ACCEPTED' : 'REJECTED',
    );
    await fetchShippingNotificationPreference();
    uni.showToast({
      title: accepted ? '已开启发货提醒' : '未开启发货提醒',
      icon: accepted ? 'success' : 'none',
    });
  } finally {
    requestingShippingNotification.value = false;
  }
}


// 更换收货地址
function changeAddress() {
  if (isStaffOrAdmin.value) {
    openAddressSelect();
    return;
  }

  uni.navigateTo({
    url: `/pages/address-list/index?mode=select&orderId=${orderId.value}&from=order-detail`,
  });
}

// 处理地址选择（从地址列表返回）
async function handleAddressSelected(
  data: string | { addressId: string; from?: string },
) {
  // Handle both string and object formats for compatibility
  const addressId = typeof data === 'string' ? data : data?.addressId;

  if (!addressId) return;

  await updateOrderAddress(addressId);
}

async function updateOrderAddress(addressId: string) {
  try {
    uni.showLoading({ title: '更新中...' });

    const res = isStaffOrAdmin.value
      ? await bindExistingOrderAddress(orderId.value, addressId)
      : await request({
          url: `/orders/${orderId.value}/address`,
          method: 'PUT',
          data: { addressId },
        });

    if (res.code === 0) {
      if (!isStaffOrAdmin.value) {
        trackTelemetryEvent({
          eventType: 'FUNNEL_STEP',
          eventName: 'order_self_edit_address',
          funnelKey: 'me_fulfillment',
          orderId: orderId.value || null,
        });
      }
      uni.showToast({
        title: '地址已更新',
        icon: 'success',
      });
      // 重新加载订单详情
      await loadOrderDetail();
    } else {
      throw new Error(res.message || '更新失败');
    }
  } catch (error) {
    console.error('Update address error:', error);
    uni.showToast({
      title: error?.message || '更新失败',
      icon: 'none',
    });
  } finally {
    uni.hideLoading();
  }
}

async function loadCustomerAddresses() {
  if (!orderId.value) return;

  addressLoading.value = true;
  try {
    const response = await listOrderCustomerAddresses(orderId.value);
    customerAddresses.value = response.data || [];
  } catch (error) {
    console.error('[Order Detail] Load customer addresses error:', error);
    uni.showToast({
      title: '地址加载失败',
      icon: 'none',
    });
  } finally {
    addressLoading.value = false;
  }
}

async function openAddressSelect() {
  if (
    !canEditAddress.value ||
    !isStaffOrAdmin.value ||
    addressModalClosing.value
  )
    return;

  addressFormVisible.value = false;
  addressSelectVisible.value = true;
  await loadCustomerAddresses();
}

function markAddressModalClosing() {
  addressModalClosing.value = true;
  if (addressModalClosingTimer) {
    clearTimeout(addressModalClosingTimer);
  }
  addressModalClosingTimer = setTimeout(() => {
    addressModalClosing.value = false;
    addressModalClosingTimer = null;
  }, 350);
}

function closeAddressSelect(markClosing = true) {
  addressSelectVisible.value = false;
  if (markClosing) {
    markAddressModalClosing();
  }
}

async function selectCustomerAddress(address: StaffOrderAddress) {
  if (!orderId.value || savingAddress.value) return;

  savingAddress.value = true;
  try {
    await bindExistingOrderAddress(orderId.value, address.id);
    uni.showToast({
      title: '地址已绑定',
      icon: 'success',
    });
    addressSelectVisible.value = false;
    await loadOrderDetail();
  } catch (error: any) {
    console.error('[Order Detail] Bind address error:', error);
    uni.showToast({
      title: error?.message || '地址绑定失败',
      icon: 'none',
    });
  } finally {
    savingAddress.value = false;
  }
}

function resetAddressForm() {
  addressForm.value = {
    recipientName: '',
    phone: order.value?.customer?.phone || '',
    province: '',
    city: '',
    district: '',
    detail: '',
    isDefault: false,
  };
  addressRegionValue.value = [];
  editingAddressId.value = '';
}

function openCreateAddressForm(options?: { allowDuringModalSwitch?: boolean }) {
  if (!canEditAddress.value || !isStaffOrAdmin.value) return;
  if (addressModalClosing.value && !options?.allowDuringModalSwitch) return;

  addressFormMode.value = 'create';
  resetAddressForm();
  addressSelectVisible.value = false;
  addressFormVisible.value = true;
}

function openCreateAddressFormFromSelect() {
  closeAddressSelect(false);
  openCreateAddressForm({ allowDuringModalSwitch: true });
}

function openEditAddressForm() {
  if (
    !canEditAddress.value ||
    !isStaffOrAdmin.value ||
    !order.value?.address ||
    addressModalClosing.value
  )
    return;

  addressSelectVisible.value = false;
  const address = order.value.address;
  addressFormMode.value = 'edit';
  editingAddressId.value = address.id || order.value.addressId || '';
  addressForm.value = {
    recipientName: address.recipientName || '',
    phone: getOrderAddressPhone(address),
    province: address.region?.province || '',
    city: address.region?.city || '',
    district: address.region?.district || '',
    detail: getOrderAddressDetail(address),
    isDefault: !!address.isDefault,
  };
  addressRegionValue.value = [
    addressForm.value.province,
    addressForm.value.city,
    addressForm.value.district,
  ].filter(Boolean);
  addressFormVisible.value = true;
}

function closeAddressForm() {
  if (savingAddress.value) return;
  addressFormVisible.value = false;
  markAddressModalClosing();
}

function onAddressRegionChange(event: any) {
  const value = event.detail.value || [];
  addressRegionValue.value = value;
  addressForm.value.province = value[0] || '';
  addressForm.value.city = value[1] || '';
  addressForm.value.district = value[2] || '';
}

function onAddressDefaultChange(event: any) {
  addressForm.value.isDefault = !!event.detail.value;
}

function validateAddressForm(): boolean {
  const form = addressForm.value;
  if (
    !form.recipientName ||
    !form.phone ||
    !form.province ||
    !form.city ||
    !form.district ||
    !form.detail
  ) {
    uni.showToast({
      title: '请填写完整收货地址',
      icon: 'none',
    });
    return false;
  }
  if (!/^1[3-9]\d{9}$/.test(form.phone)) {
    uni.showToast({
      title: '手机号格式不正确，请输入 11 位手机号',
      icon: 'none',
    });
    return false;
  }
  return true;
}

async function saveAddressForm() {
  if (!orderId.value || savingAddress.value || !validateAddressForm()) return;

  const form = addressForm.value;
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
  };

  savingAddress.value = true;
  try {
    if (addressFormMode.value === 'edit' && editingAddressId.value) {
      await updateOrderCustomerAddress(
        orderId.value,
        editingAddressId.value,
        payload,
      );
    } else {
      await createOrderCustomerAddress(orderId.value, payload);
    }

    uni.showToast({
      title: '地址已保存',
      icon: 'success',
    });
    addressFormVisible.value = false;
    await loadOrderDetail();
  } catch (error: any) {
    console.error('[Order Detail] Save address error:', error);
    uni.showToast({
      title: error?.message || '保存失败',
      icon: 'none',
    });
  } finally {
    savingAddress.value = false;
  }
}

// 重新计算可选日期和选择器初始值。
// 角色也要一起监听：用户信息可能比订单晚一步从 storage / 接口拿到。
function syncProductionDatePicker(newDate?: string | null) {
  const state = resolveProductionDatePickerState({
    orderDate: newDate,
    isAdmin: userInfo.value.role === 'ADMIN',
  });

  minDateStr.value = state.minDate;
  selectedDate.value = state.selectedDate;
  postponingOnly.value = state.postponingOnly;
}

watch(
  [() => order.value?.targetProductionDate, () => userInfo.value.role],
  ([newDate]) => syncProductionDatePicker(newDate),
  { immediate: true },
);

// 页面停留跨过早上 6 点、或从后台切回来时，打开选择器前再收紧一次
function prepareProductionDatePicker() {
  syncProductionDatePicker(order.value?.targetProductionDate ?? null);
}

// 日期选择确认
function onDateSelected(e: any) {
  const newDateStr = String(e?.detail?.value || '');
  // 页面跨过 6 点后，选择器里的旧日期可能已经不合规，兜底再挡一次
  if (!newDateStr || newDateStr < minDateStr.value) {
    uni.showToast({
      title: '最早可选日期已更新，请重试',
      icon: 'none',
    });
    return;
  }

  const currentDateStr = order.value?.targetProductionDate
    ? formatShanghaiDateOnly(order.value.targetProductionDate)
    : '';

  if (currentDateStr && newDateStr === currentDateStr) {
    uni.showToast({
      title: '制作日期没有变化',
      icon: 'none',
    });
    return;
  }

  // 明确让顾客看到“从哪天改到哪天”，避免点开→直接确定就把订单推迟
  uni.showModal({
    title: '确认改期',
    content: `制作日期将从 ${
      formatMonthDay(currentDateStr) || '未设置'
    } 改到 ${formatMonthDay(newDateStr)}，确认吗？`,
    success: (result) => {
      if (result.confirm) {
        void updateOrderDate(newDateStr);
      }
    },
  });
}

async function updateOrderDate(newDateStr: string) {
  try {
    uni.showLoading({ title: '更新中...' });

    const res = await request({
      url: `/orders/${orderId.value}/production-date`,
      method: 'PUT',
      data: {
        targetProductionDate: newDateStr,
      },
    });

    if (res.code === 0) {
      trackTelemetryEvent({
        eventType: 'FUNNEL_STEP',
        eventName: 'order_self_edit_date',
        funnelKey: 'me_fulfillment',
        orderId: orderId.value || null,
      });
      uni.showToast({
        title: '修改成功',
        icon: 'success',
      });
      // 重新加载订单详情
      await loadOrderDetail();
    } else {
      throw new Error(res.message || '修改失败');
    }
  } catch (error) {
    console.error('Update production date error:', error);
    uni.showToast({
      title: error?.message || '修改失败',
      icon: 'none',
    });
  } finally {
    uni.hideLoading();
  }
}

onPullDownRefresh(async () => {
  if (!orderId.value) {
    uni.stopPullDownRefresh();
    return;
  }
  await loadOrderDetail(true);
  uni.stopPullDownRefresh();
});

// 分享照片相关 - 预获取的分享 token（只有获取成功时才会有值）
const shareToken = ref<string>('');
const shareTokenOrderId = ref<string>('');
const sharePhotoImageUrl = ref<string>('');
const sharePhotoSourceUrl = ref<string>('');
const isPreparingSharePhotoImage = ref(false);

function getFirstProductionPhotoUrl(): string {
  return order.value?.productionPhotos?.photos?.[0] || '';
}

function getProductionPhotosShareDogName(): string {
  const names = new Set<string>();

  order.value?.items?.forEach((item) => {
    const dogName = (item.dog?.name || item.dogName || '').trim();
    if (dogName && dogName !== '未知狗狗') {
      names.add(dogName);
    }
  });

  const dogNames = Array.from(names);
  if (dogNames.length === 0) {
    return 'Setar赛文的食堂';
  }
  if (dogNames.length === 1) {
    return dogNames[0];
  }
  return `${dogNames[0]}等${dogNames.length}只狗狗`;
}

function getProductionPhotosShareTitle(): string {
  const dogName = getProductionPhotosShareDogName();
  return `${dogName}原料照片`;
}

function getProductionPhotosShareImageUrl(): string {
  return (
    sharePhotoImageUrl.value || normalizeImageUrl(getFirstProductionPhotoUrl())
  );
}

async function prefetchSharePhotoImage() {
  const firstPhoto = getFirstProductionPhotoUrl();
  if (!firstPhoto) {
    sharePhotoImageUrl.value = '';
    sharePhotoSourceUrl.value = '';
    isPreparingSharePhotoImage.value = false;
    return;
  }

  const normalizedPhoto = normalizeImageUrl(firstPhoto);
  if (!normalizedPhoto) {
    sharePhotoImageUrl.value = '';
    sharePhotoSourceUrl.value = '';
    isPreparingSharePhotoImage.value = false;
    return;
  }

  if (
    sharePhotoSourceUrl.value === normalizedPhoto &&
    sharePhotoImageUrl.value
  ) {
    return;
  }
  if (
    sharePhotoSourceUrl.value === normalizedPhoto &&
    isPreparingSharePhotoImage.value
  ) {
    return;
  }

  sharePhotoSourceUrl.value = normalizedPhoto;
  sharePhotoImageUrl.value = '';

  if (!/^https?:\/\//.test(normalizedPhoto)) {
    sharePhotoImageUrl.value = normalizedPhoto;
    return;
  }

  isPreparingSharePhotoImage.value = true;

  try {
    const downloadRes = await uni.downloadFile({
      url: normalizedPhoto,
    });

    if (sharePhotoSourceUrl.value !== normalizedPhoto) {
      return;
    }

    const statusCode = Number(downloadRes.statusCode || 0);
    if (statusCode >= 200 && statusCode < 300 && downloadRes.tempFilePath) {
      sharePhotoImageUrl.value = downloadRes.tempFilePath;
      console.log('[Order Detail] Share photo image downloaded successfully');
      return;
    }

    sharePhotoImageUrl.value = normalizedPhoto;
    console.warn(
      '[Order Detail] Share photo image download failed:',
      downloadRes,
    );
  } catch (error) {
    if (sharePhotoSourceUrl.value === normalizedPhoto) {
      sharePhotoImageUrl.value = normalizedPhoto;
    }
    console.warn('[Order Detail] Error downloading share photo image:', error);
  } finally {
    if (sharePhotoSourceUrl.value === normalizedPhoto) {
      isPreparingSharePhotoImage.value = false;
    }
  }
}

// 预获取分享 token
async function prefetchShareToken() {
  // 如果已有 token，不再重复获取
  if (shareToken.value && shareTokenOrderId.value === order.value?.id) {
    return;
  }

  if (!order.value) {
    return;
  }

  // 检查是否有照片
  if (!order.value.productionPhotos?.photos?.length) {
    shareToken.value = '';
    shareTokenOrderId.value = '';
    return;
  }

  try {
    const response = await request({
      url: `/orders/${order.value.id}/share-photos`,
      method: 'POST',
    });

    if (response.code === 0 && response.data?.token) {
      shareToken.value = response.data.token;
      shareTokenOrderId.value = order.value.id;
      console.log('[Order Detail] Share token prefetched successfully');
    } else {
      console.log(
        '[Order Detail] Failed to prefetch share token:',
        response.message,
      );
    }
  } catch (error) {
    console.error('[Order Detail] Error prefetching share token:', error);
  }
}

// 定义分享内容 - 使用预获取的 token（同步返回）
onShareAppMessage((e: any) => {
  // 判断是否是分享照片按钮触发的
  const isSharePhotos = e?.target?.dataset?.shareType === 'photos';
  trackShareAction('app_message', 'pages/order-detail/index', {
    shareType: isSharePhotos ? 'production_photos' : 'order_detail',
  });

  if (isSharePhotos) {
    // 使用预获取的 token，直接返回同步结果
    // 如果 token 不存在，按钮不会显示，所以这里 token 一定存在
    return {
      title: getProductionPhotosShareTitle(),
      path: `/pages/shared-photos/index?token=${shareToken.value}`,
      imageUrl: getProductionPhotosShareImageUrl(),
    };
  }

  // 默认分享订单详情页
  return {
    title: 'Setar赛文的食堂订单详情',
    path: `/pages/order-detail/index?id=${order.value?.id || ''}`,
    imageUrl: '',
  };
});

function formatOrderId(id: string): string {
  return id.substring(0, 8) + '...';
}

function formatDate(dateStr?: string | null): string {
  if (!dateStr) return '-';
  const date = new Date(dateStr);
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function formatAmount(amount?: number): string {
  if (!amount) return '0.00';
  return amount.toFixed(2);
}

function formatPhone(phone?: string): string {
  if (!phone) return '';
  if (phone.length !== 11) return phone;
  return phone.replace(/(\d{3})\d{4}(\d{4})/, '$1****$2');
}

function formatPhoneForOrderStaff(phone?: string): string {
  if (!phone) return '';
  return isStaffOrAdmin.value ? phone : formatPhone(phone);
}

function formatRegionText(region?: {
  province?: string;
  city?: string;
  district?: string;
}): string {
  if (!region) return '';
  return [region.province, region.city, region.district]
    .filter(Boolean)
    .join(' ');
}

function getOrderAddressPhone(address: NonNullable<Order['address']>): string {
  return address.phone || address.recipientPhone || '';
}

function getOrderAddressRegionText(
  address: NonNullable<Order['address']>,
): string {
  return address.regionText || formatRegionText(address.region);
}

function getOrderAddressDetail(address: NonNullable<Order['address']>): string {
  return address.detailAddress || address.detail || '';
}

function formatAdjustmentText(): string {
  const amount = displayAdjustmentAmount.value;
  const absAmount = Math.abs(amount).toFixed(2);
  if (amount < 0) return `建议退差价 ¥${absAmount}`;
  if (amount > 0) return `建议补收 ¥${absAmount}`;
  if (visibleSettlementAdjustments.value.length > 0) return '差价已处理';
  return '无需调整';
}

function formatSettlementAdjustmentAmount(amount: number, status: string): string {
  const absAmount = Math.abs(Number(amount || 0)).toFixed(2);
  const prefix = getSettlementAdjustmentAmountPrefix(amount, status);
  if (prefix) return `${prefix} ¥${absAmount}`;
  return '¥0.00';
}

function getSettlementAdjustmentAmountPrefix(
  amount: number,
  status: string,
): string {
  if (amount === 0) return '';
  if (status === 'SETTLED') {
    return amount > 0 ? '已补' : '已退';
  }
  if (status === 'CANCELLED') {
    return '已取消';
  }
  return amount > 0 ? '待补' : '待退';
}

function getAdjustmentStatusText(status: string): string {
  const statusMap: Record<string, string> = {
    PENDING: '待处理',
    SETTLED: '已处理',
    CANCELLED: '已取消',
  };
  return statusMap[status] || status;
}

function calculateUnitPrice(item: OrderItem): number {
  if (!item.packageCount || item.packageCount === 0) return 0;
  return (item.totalPrice || 0) / item.packageCount;
}

/**
 * 商品卡上的分装概览：单规格给「3 袋 · 每袋 300g」，多规格用分装明细。
 */
function productPackageSummary(item: {
  packagePlan?: Array<{ packageSpecG: number; packageCount: number }>;
  packageSpecG?: number;
  packageCount?: number;
}): string {
  const rows = (item.packagePlan || []).filter(
    (row) => Number(row?.packageSpecG) > 0 && Number(row?.packageCount) > 0,
  );
  if (rows.length === 1) {
    return `${rows[0].packageCount} 袋 · 每袋 ${Math.round(
      Number(rows[0].packageSpecG),
    )}g`;
  }
  if (rows.length > 1) {
    return formatPackagePlan(item);
  }
  const count = Number(item.packageCount) || 0;
  const spec = Math.round(Number(item.packageSpecG) || 0);
  return count > 0 && spec > 0 ? `${count} 袋 · 每袋 ${spec}g` : '';
}

function formatPackagePlan(item: {
  packagePlan?: Array<{ packageSpecG: number; packageCount: number }>;
  packageSpecG?: number;
  packageCount?: number;
}): string {
  const packagePlanRows = (item.packagePlan || [])
    .map((row) => {
      const packageSpecG = Number(row?.packageSpecG);
      const packageCount = Number(row?.packageCount);
      if (
        !Number.isFinite(packageSpecG) ||
        !Number.isFinite(packageCount) ||
        packageSpecG <= 0 ||
        packageCount <= 0
      ) {
        return '';
      }
      return `${packageSpecG}g×${packageCount}袋`;
    })
    .filter(Boolean);

  if (packagePlanRows.length > 0) {
    return packagePlanRows.join('，');
  }

  return `${item.packageSpecG || 0}g×${item.packageCount || 0}袋`;
}

function getStatusText(orderOrStatus: Order | string): string {
  const status = typeof orderOrStatus === 'string' ? orderOrStatus : orderOrStatus.status
  if (typeof orderOrStatus !== 'string' && isRefundedOrder(orderOrStatus)) {
    return '已退款（钱款原路退回）'
  }
  // Phase 9: Simplified status text aligned with e-commerce standards
  const statusMap: Record<string, string> = {
    INIT: '待确认',
    PENDING_PAYMENT: '待付款',
    PAID: '已付款',
    PURCHASING: '采购中',
    IN_PRODUCTION: '生产中',
    FREEZING: '急冻中',
    SHIPPED: '已发货',
    COMPLETED: '已完成',
    CANCELLED: '已取消',
    AFTERSALE: '售后中',
  };
  return statusMap[status] || getOrderStatusText(status);
}

function getStatusColor(orderOrStatus: Order | string): string {
  const status = typeof orderOrStatus === 'string' ? orderOrStatus : orderOrStatus.status
  if (typeof orderOrStatus !== 'string' && isRefundedOrder(orderOrStatus)) {
    return '#1e3a2f'
  }
  const colorMap: Record<string, string> = {
    INIT: '#968f6d',
    PENDING_PAYMENT: '#b08d4f',
    PAID: '#1e3a2f',
    PURCHASING: '#8a6b33',
    IN_PRODUCTION: '#1e3a2f',
    FREEZING: '#2b5040',
    SHIPPED: '#1e3a2f',
    COMPLETED: '#1e3a2f',
    CANCELLED: '#968f6d',
    AFTERSALE: '#b4553f',
  };
  return colorMap[status] || '#968f6d';
}

function isRefundedOrder(currentOrder: Order): boolean {
  return currentOrder.status === 'CANCELLED' && (
    orderFinancialSummary.value?.refundStatus?.success === true ||
    currentOrder.refundStatus?.success === true
  )
}

function getCarrierName(code?: string): string {
  const carrierMap: Record<string, string> = {
    SF: '顺丰速运',
    STO: '申通快递',
    YTO: '圆通速递',
    ZTO: '中通快递',
    EMS: 'EMS',
  };
  return carrierMap[code || ''] || code || '-';
}

function copyOrderId() {
  uni.setClipboardData({
    data: order.value?.orderNo || order.value?.id || '',
    success: () => {
      uni.showToast({ title: '订单号已复制', icon: 'success' });
    },
  });
}

const customerPackages = ref<
  Array<{ id: string; carrierCode: string; trackingNumber: string; sortOrder: number }>
>([])

/** 拉这一单的包裹列表（拆包时会有多条）；拿不到就当空，保持老渲染 */
async function loadCustomerPackages() {
  const orderIdValue = order.value?.id
  if (!orderIdValue) {
    customerPackages.value = []
    return
  }
  try {
    const response = await request({
      url: `/orders/${orderIdValue}/shipment`,
      method: 'GET',
      quiet: true,
      suppressErrorToast: true,
    })
    customerPackages.value = Array.isArray(response?.data) ? response.data : []
  } catch (error) {
    customerPackages.value = []
  }
}

function copyPackageTracking(tracking: string) {
  uni.setClipboardData({ data: tracking })
}

function openWechatLogistics(trackingNumber?: string) {
  const currentOrderId = order.value?.id || orderId.value;
  if (!currentOrderId) return;
  navigateToWechatLogistics({
    kind: 'fresh',
    orderId: currentOrderId,
    trackingNumber,
  });
}

function copyTrackingNumber() {
  uni.setClipboardData({
    data: order.value?.trackingNumber || '',
    success: () => {
      uni.showToast({ title: '运单号已复制', icon: 'success' });
    },
  });
}

function copyAddress() {
  if (!order.value?.address) return;

  const address = order.value.address;
  const fullAddress = `${address.recipientName} ${getOrderAddressPhone(address)} ${getOrderAddressRegionText(address)} ${getOrderAddressDetail(address)}`;

  uni.setClipboardData({
    data: fullAddress,
    success: () => {
      uni.showToast({ title: '地址已复制', icon: 'success' });
    },
  });
}

// 取消订单
async function cancelOrder() {
  uni.showModal({
    title: '确认取消',
    content: '确定要取消这个订单吗？',
    success: async (res) => {
      if (res.confirm) {
        try {
          uni.showLoading({ title: '取消中...' });
          const result = await request({
            url: `/orders/${orderId.value}/cancel`,
            method: 'POST',
            data: {
              reason: '用户主动取消',
            },
          });
          if (result.code === 0) {
            uni.showToast({
              title: '订单已取消',
              icon: 'success',
            });
            // 重新加载订单详情
            loadOrderDetail();
          }
        } catch (error) {
          uni.showToast({
            title: '取消失败',
            icon: 'none',
          });
        } finally {
          uni.hideLoading();
        }
      }
    },
  });
}

// 已付款（尚未进入采购）订单：商业单走原路退回微信，内部自用单直接 0 元取消
async function cancelPaidOrder() {
  if (cancellingPaidOrder.value || !orderId.value) return;

  const isSelfUse = Boolean(order.value?.isSelfUse);

  if (
    !isSelfUse &&
    orderRefundStatus.value &&
    !orderRefundStatus.value.success &&
    ['PROCESSING', 'PENDING'].includes(String(orderRefundStatus.value.status || ''))
  ) {
    uni.showToast({
      title: '退款正在处理中，请耐心等待',
      icon: 'none',
    });
    return;
  }

  uni.showModal({
    title: isSelfUse ? '取消内部自用单' : '取消订单并全额退款',
    content: isSelfUse
      ? '订单尚未进入采购，确认后将直接取消内部自用单（0 元单不涉及退款）。是否继续？'
      : '订单尚未进入采购，确认取消后将全额原路退回微信。是否继续？',
    confirmText: '确认取消',
    cancelText: '暂不取消',
    success: async (res) => {
      if (!res.confirm || cancellingPaidOrder.value) return;
      cancellingPaidOrder.value = true;
      try {
        uni.showLoading({ title: isSelfUse ? '取消中...' : '申请退款中...' });
        const result = await request<Order>({
          url: `/orders/${orderId.value}/cancel`,
          method: 'POST',
          suppressErrorToast: true,
          data: {
            reason: isSelfUse ? '管理员取消内部自用单' : '用户主动取消',
          },
        });
        if (result.code === 0) {
          const refundStatus = result.data?.refundStatus;
          if (isSelfUse) {
            uni.showToast({
              title: '内部自用单已取消',
              icon: 'success',
            });
          } else if (
            refundStatus &&
            !refundStatus.success &&
            ['PROCESSING', 'PENDING'].includes(String(refundStatus.status || ''))
          ) {
            uni.showToast({
              title: '退款处理中，预计很快原路退回',
              icon: 'none',
              duration: 2500,
            });
          } else {
            uni.showToast({
              title: '订单已取消，已发起全额退款',
              icon: 'success',
            });
          }
          await loadOrderDetail(true);
        } else {
          uni.showModal({
            title: '无法自助取消',
            content: result.message || '请联系客服协助处理。',
            confirmText: '联系客服',
            cancelText: '知道了',
            success: (modalRes) => {
              if (modalRes.confirm) {
                contactService();
              }
            },
          });
          await loadOrderDetail(true);
        }
      } catch (error: any) {
        uni.showModal({
          title: '无法自助取消',
          content: error?.message || '请联系客服协助处理。',
          confirmText: '联系客服',
          cancelText: '知道了',
          success: (modalRes) => {
            if (modalRes.confirm) {
              contactService();
            }
          },
        });
        await loadOrderDetail(true);
      } finally {
        cancellingPaidOrder.value = false;
        uni.hideLoading();
      }
    },
  });
}

function requestWechatPayment(payment: WechatPaymentResult): Promise<void> {
  return requestWechatOrderPayment(payment, {
    funnelKey: order.value?.type === 'TASTING_PACK' ? 'tasting_pack' : 'fresh_food',
    orderId: order.value?.id || null,
    channel: order.value?.type === 'TASTING_PACK' ? 'tasting_pack' : 'fresh_food',
  });
}

async function loadCustomerServiceConfig() {
  try {
    const res = await request<CustomerServiceConfig>({
      url: '/platform-config/customer-service',
      method: 'GET',
      quiet: true,
      suppressErrorToast: true,
    } as any);

    if (res.code === 0 && res.data) {
      customerServiceConfig.value = {
        ...customerServiceConfig.value,
        ...res.data,
      };
    }
  } catch (error) {
    console.warn('[Order Detail] Load customer service config failed:', error);
  }
}

// 立即付款
async function payOrder() {
  if (paying.value || paymentExpired.value || paymentConfirming.value) {
    return;
  }

  try {
    paying.value = true;
    uni.showLoading({ title: '调起支付中...' });

    const res = await createWechatPayment(orderId.value);
    if (res.code !== 0 || !res.data) {
      throw new Error(res.message || '支付失败');
    }

    uni.hideLoading();
    await requestWechatPayment(res.data);

    // 微信已确认扣款成功，但后端回调确认可能有延迟：进入"确认中"中间态，防止重复支付
    paymentConfirming.value = true;
    uni.showToast({
      title: '支付成功，正在确认',
      icon: 'success',
    });

    await loadOrderDetail(true);
    if (isPaymentSettled()) {
      paymentConfirming.value = false;
      await maybePromptShippingNotificationAfterPayment();
      return;
    }

    pollPaymentConfirmation(1);
  } catch (error: any) {
    console.error('Payment error:', error);
    const errorMessage = error?.errMsg?.includes('cancel')
      ? '未扣款，订单仍为待付款'
      : error instanceof Error
        ? error.message
        : '支付失败，请重试';
    uni.showToast({
      title: errorMessage,
      icon: 'none',
    });
  } finally {
    paying.value = false;
    uni.hideLoading();
  }
}

// 支付是否已确认（状态离开待付款即视为后端已确认）
function isPaymentSettled(): boolean {
  const status = order.value?.status;
  return Boolean(status && status !== 'PENDING_PAYMENT' && status !== 'INIT');
}

// 支付确认轮询：每 2 秒刷新一次订单状态，最多约 16 秒
async function pollPaymentConfirmation(attempt: number) {
  if (!pageActive || !paymentConfirming.value) {
    return;
  }

  if (attempt > 8) {
    paymentConfirming.value = false;
    uni.showToast({
      title: '支付结果确认中，可下拉刷新',
      icon: 'none',
      duration: 2500,
    });
    return;
  }

  await new Promise((resolve) => setTimeout(resolve, 2000));
  if (!pageActive || !paymentConfirming.value) {
    return;
  }

  try {
    await loadOrderDetail(true);
  } catch (error) {
    console.warn('[Payment poll] refresh failed:', error);
  }

  if (isPaymentSettled()) {
    paymentConfirming.value = false;
    uni.showToast({
      title: '支付成功',
      icon: 'success',
    });
    await maybePromptShippingNotificationAfterPayment();
    return;
  }

  pollPaymentConfirmation(attempt + 1);
}

// 联系客服
function contactService() {
  openCustomerServiceChat(customerServiceConfig.value as any, {
    sourceType: 'ORDER',
    orderId: orderId.value,
    orderNo: order.value?.orderNo || order.value?.id,
    title: customerServiceOrderTitle.value,
    path: customerServiceOrderPath.value,
    imageUrl: orderCenterCover.value,
  });
}

// 确认收货
async function confirmReceived() {
  uni.showModal({
    title: '确认收货',
    content: '确认已收到商品吗？',
    success: async (res) => {
      if (res.confirm) {
        try {
          uni.showLoading({ title: '确认中...' });
          await confirmWechatReceiptBeforeInternalComplete(order.value);
          const result = await request({
            url: `/orders/${orderId.value}/complete`,
            method: 'POST',
          });
          if (result.code !== 0) {
            throw new Error(result.message || '确认失败');
          }
          uni.showToast({
            title: '已确认收货',
            icon: 'success',
          });
          loadOrderDetail();
        } catch (error: any) {
          uni.showToast({
            title: error?.message || '确认失败',
            icon: 'none',
          });
        } finally {
          uni.hideLoading();
        }
      }
    },
  });
}

// 再次购买
async function buyAgain() {
  if (!order.value?.items || order.value.items.length === 0) {
    uni.showToast({
      title: '订单中没有商品',
      icon: 'none',
    });
    return;
  }
  trackTelemetryEvent({
    eventType: 'FUNNEL_STEP',
    eventName: 'order_buy_again',
    funnelKey: 'me_fulfillment',
    orderId: orderId.value || null,
    properties: { isStockOrder: isStockOrder.value, orderType: order.value.type },
  });

  const firstItem = order.value.items[0];
  if (isStockOrder.value) {
    const snap = (firstItem.recipeSnapshot ?? {}) as Record<string, any>;
    const packKey =
      snap.tastingPackCode || (firstItem as any).tastingPackId || snap.id;
    if (!packKey) {
      uni.showToast({ title: '试吃装信息不完整', icon: 'none' });
      return;
    }
    uni.navigateTo({
      url: `/pages/tasting-pack/index?packId=${encodeURIComponent(String(packKey))}`,
    });
    return;
  }

  if (order.value.type === 'FRESH_FOOD' && order.value.items.length > 1) {
    const dogMeals = Number(firstItem.dog?.mealsPerDay || 2);
    const validItems = order.value.items
      .map((it) => {
        const snap = (it.recipeSnapshot ?? {}) as Record<string, any>;
        const recipeId = String(snap.recipeId || snap.id || '');
        if (!recipeId) return null;
        const inferred = inferFreshCartModeFromOrderItem(
          {
            quantityG: it.quantityG,
            packageCount: it.packageCount,
            packageSpecG: it.packageSpecG,
            packagePlan: it.packagePlan,
            dailyIntakeG: it.dailyIntakeG,
            discountTag: (it as any).discountTag,
            discountRate: (it as any).discountRate,
          },
          dogMeals,
        );
        return {
          recipeId,
          baseRecipeId: recipeId,
          seriesId: snap.seriesId || snap.series_id || null,
          name: String(snap.name || '鲜食食谱'),
          coverImageUrl: snap.coverImageUrl || null,
          mode: inferred.mode,
          cycleDays: inferred.cycleDays,
          packagePlan: inferred.packagePlan,
        };
      })
      .filter((x): x is NonNullable<typeof x> => Boolean(x));

    if (validItems.length > 1) {
      const dogId = firstItem.dogId || firstItem.dog?.id || '';
      if (dogId) {
        setSelectedCartDogId(String(dogId));
      }
      importRecipesIntoFreshCart(validItems);
      const dogQuery = dogId
        ? `?dogId=${encodeURIComponent(String(dogId))}&repurchaseOrderId=${encodeURIComponent(order.value.id)}`
        : `?repurchaseOrderId=${encodeURIComponent(order.value.id)}`;
      uni.navigateTo({
        url: `/pages/fresh-cart/index${dogQuery}`,
      });
      return;
    }
  }

  const recipeId = firstItem.recipeSnapshot?.id;

  if (!recipeId) {
    uni.showToast({
      title: '食谱信息不完整',
      icon: 'none',
    });
    return;
  }

  try {
    // 检查食谱状态
    uni.showLoading({ title: '检查中...' });

    const res = await request({
      url: `/recipes/${recipeId}`,
      method: 'GET',
    });

    if (res.code === 0 && res.data) {
      const recipe = res.data;

      // 后端食谱上架状态使用 PUBLIC；ACTIVE 仅作为旧数据兼容。
      if (!['PUBLIC', 'ACTIVE'].includes(recipe.status)) {
        uni.showModal({
          title: '提示',
          content: '该食谱已下架，无法再次购买',
          showCancel: false,
        });
        return;
      }

      const dogId = firstItem.dogId || firstItem.dog?.id || '';
      const previousLifeStage =
        firstItem.recipeSnapshot?.series_life_stage || recipe.selectedLifeStage || '';
      const queryPairs = buildBuyAgainQueryPairs({
        recipeId,
        dogId,
        sourceOrderId: order.value?.id,
        packageCount: firstItem.packageCount,
        packageSpecG: firstItem.packageSpecG,
        packagePlan: firstItem.packagePlan,
        dailyIntakeG: firstItem.dailyIntakeG,
        previousLifeStage,
      });
      const queryString = queryPairs.join('&');

      // 跳转到订购成品页
      uni.hideLoading();
      uni.navigateTo({
        url: `/pages/recipe-order/index?${queryString}`,
      });
    } else {
      throw new Error('获取食谱信息失败');
    }
  } catch (error) {
    console.error('Check recipe error:', error);
    uni.showToast({
      title: '检查食谱失败',
      icon: 'none',
    });
  } finally {
    uni.hideLoading();
  }
}

// 计算总袋数
function getTotalPackageCount(): number {
  if (!order.value?.items) return 0;
  return order.value.items.reduce(
    (sum, item) => sum + (item.packageCount || 0),
    0,
  );
}

// 计算每袋单价（包含运费）
function calculatePricePerPackage(): string {
  if (!order.value?.amountTotal || !getTotalPackageCount()) return '0.00';
  const pricePerPackage = order.value.amountTotal / getTotalPackageCount();
  return pricePerPackage.toFixed(2);
}

// 获取售后类型文本
function getAftersaleTypeText(type?: string): string {
  const typeMap: Record<string, string> = {
    REFUND: '申请退款',
    REMAKE: '申请重做',
    COMPLAINT: '投诉建议',
    RESOLVED: '已解决',
    RESHIP: '免费补发',
  };
  return typeMap[type || ''] || '';
}

// 申请售后（统一入口）
function applyAftersaleType(type: 'REFUND' | 'REMAKE' | 'COMPLAINT') {
  if (type === 'REFUND') {
    const currentStatusText = order.value
      ? getStatusText(order.value)
      : '当前流程';
    uni.showModal({
      title: '申请退款前请确认',
      content: `订单已进入【${currentStatusText}】。建议您先联系客服沟通处理；如仍需退款，可继续提交退款理由，客服/管理员审核后处理。`,
      cancelText: '联系客服',
      confirmText: '继续退款',
      success: (res) => {
        if (res.confirm) {
          navigateToAftersaleApply(type);
        } else if (res.cancel) {
          contactService();
        }
      },
    });
    return;
  }

  navigateToAftersaleApply(type);
}

function navigateToAftersaleApply(type: 'REFUND' | 'REMAKE' | 'COMPLAINT') {
  uni.navigateTo({
    url: `/pages/aftersale-apply/index?orderId=${orderId.value}&type=${type}`,
  });
}

// 预览售后图片
function previewAftersaleImage(index: number) {
  if (
    !order.value?.aftersalePhotos ||
    order.value.aftersalePhotos.length === 0
  ) {
    return;
  }

  uni.previewImage({
    current: index,
    urls: order.value.aftersalePhotos,
  });
}

// 预览原料照片
function previewProductionPhotos(index: number) {
  if (
    !order.value?.productionPhotos ||
    !order.value.productionPhotos.photos ||
    order.value.productionPhotos.photos.length === 0
  ) {
    return;
  }

  uni.previewImage({
    current: index,
    urls: order.value.productionPhotos.photos,
  });
}

// 申请售后（底部按钮统一入口，默认聚焦"申请退款"，不再默认成"投诉"）

// 申请退款（旧函数，保留向后兼容）
async function applyRefund() {
  applyAftersaleType('REFUND');
}
</script>

<style scoped>
.order-detail-page {
  min-height: 100vh;
  background-color: #f0f3e9;
  /* 和固定底栏等高 + 安全区，最后一段不会被压住（2026-11-09） */
  padding-bottom: calc(150rpx + env(safe-area-inset-bottom));
}

.order-error-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  min-height: 60vh;
  padding: 60rpx 40rpx;
  text-align: center;
}

.order-error-badge {
  width: 88rpx;
  height: 88rpx;
  border-radius: 50%;
  background-color: #f7e9e3;
  border: 2rpx solid rgba(180, 85, 63, 0.35);
  color: #b4553f;
  font-size: 46rpx;
  font-weight: 800;
  display: flex;
  align-items: center;
  justify-content: center;
  margin-bottom: 24rpx;
}

.order-error-title {
  font-size: 34rpx;
  font-weight: 700;
  color: #26261f;
  margin-bottom: 12rpx;
}

.order-error-desc {
  font-size: 24rpx;
  color: #6b6653;
  margin-bottom: 48rpx;
  line-height: 1.5;
}

.order-error-actions {
  display: flex;
  gap: 24rpx;
}

.order-error-btn {
  min-width: 200rpx;
  height: 64rpx;
  line-height: 64rpx;
  padding: 0 32rpx;
  font-size: 28rpx;
  border-radius: 999rpx;
  border: none;
}

.order-error-btn::after {
  border: none;
}

.order-error-btn.retry {
  background-color: #1e3a2f;
  color: #f3eddd;
}

.order-error-btn.back {
  background-color: #fbfcf7;
  color: #1e3a2f;
  border: 1rpx solid #e3e6d4;
}

.order-detail {
  padding: 20rpx;
}

/* 底部操作按钮 */
.bottom-actions {
  position: fixed;
  bottom: 0;
  left: 0;
  right: 0;
  background-color: #fbfcf7;
  padding: 16rpx 20rpx calc(16rpx + env(safe-area-inset-bottom));
  border-top: 1rpx solid #e3e6d4;
  box-shadow: 0 -2rpx 8rpx rgba(30, 46, 36, 0.06);
  z-index: 100;
}

.action-buttons {
  display: flex;
  gap: 16rpx;
}

.btn-action {
  flex: 1;
  height: 64rpx;
  line-height: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  box-sizing: border-box;
  border-radius: 999rpx;
  font-size: 28rpx;
  border: none;
  text-align: center;
}

.btn-cancel {
  background-color: #fbfcf7;
  color: #6b6653;
  border: 1rpx solid #e3e6d4;
}

.btn-primary {
  background-color: #1e3a2f;
  color: #f3eddd;
}

.btn-secondary {
  background-color: #fbfcf7;
  color: #b08d4f;
  border: 1rpx solid #1e3a2f;
}

.order-type-tag {
  font-size: 24rpx;
  color: #b08d4f;
  margin-bottom: 20rpx;
  padding: 10rpx 20rpx;
  background-color: #fbfcf7;
  border-radius: 8rpx;
  display: inline-block;
  text-align: center;
}

.progress-section {
  background-color: #fbfcf7;
  border-radius: 16rpx;
  margin-bottom: 20rpx;
  overflow: hidden;
}

.section {
  background-color: #fbfcf7;
  border: 1rpx solid #e5e8d4;
  border-radius: 24rpx;
  box-shadow: 0 8rpx 24rpx rgba(30, 46, 36, 0.05);
  padding: 24rpx;
  margin-bottom: 20rpx;
}

.section-title {
  font-size: 28rpx;
  font-weight: bold;
  color: #26261f;
  margin-bottom: 20rpx;
}

/* 服务说明里的两行字（2026-10-31 收口，只保留模板在用的规则） */
.merchant-note-item {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 20rpx;
}

.merchant-note-label {
  flex-shrink: 0;
  min-width: 136rpx;
  font-size: 20rpx;
  color: #6b6653;
}

.merchant-note-value {
  flex: 1;
  min-width: 0;
  text-align: right;
  font-size: 24rpx;
  color: #26261f;
  line-height: 1.5;
  word-break: break-word;
  overflow-wrap: anywhere;
}

.merchant-note-list {
  display: flex;
  flex-direction: column;
  gap: 16rpx;
  padding: 20rpx;
  border-radius: 12rpx;
  background-color: #fbfcf7;
}

.address-line .buyer-value {
  text-align: right;
}

.info-row {
  display: flex;
  align-items: center;
  margin-bottom: 16rpx;
  font-size: 24rpx;
}

.info-row:last-child {
  margin-bottom: 0;
}

.label {
  color: #26261f;
  margin-right: 20rpx;
  min-width: 150rpx;
}

.value {
  color: #26261f;
  flex: 1;
  word-break: break-all;
}

.address-value {
  display: flex;
  flex-direction: column;
  gap: 4rpx;
  line-height: 1.5;
  flex: 1;
}

.address-row {
  align-items: flex-start;
}

.address-content {
  flex: 1;
  display: flex;
  flex-direction: row;
  align-items: flex-start;
  gap: 12rpx;
}

.address-actions {
  display: flex;
  flex-direction: column;
  gap: 8rpx;
  flex-shrink: 0;
}

.value-with-action {
  flex: 1;
  display: flex;
  align-items: flex-start;
  gap: 12rpx;
}

.order-id {
  font-family: monospace;
  font-size: 24rpx;
}

.status {
  font-weight: 500;
}

.amount {
  font-size: 28rpx;
  font-weight: bold;
  color: #b4553f;
}

.settlement-section {
  margin-bottom: 20rpx;
}

.settlement-card {
  padding: 22rpx;
  border-radius: 12rpx;
  border-left: 6rpx solid #1e3a2f;
  background-color: #eef2e4;
}

.settlement-card.refund {
  border-left-color: #b08d4f;
  background-color: #f6efe0;
}

.settlement-card.extra-payment {
  border-left-color: #e3e6d4;
  background-color: #f6efe0;
}

.refund-status-section {
  margin-bottom: 20rpx;
}

.refund-status-card {
  padding: 22rpx;
  border-radius: 12rpx;
  border-left: 6rpx solid #1e3a2f;
  background-color: #eef2e4;
}

.refund-status-card.success {
  border-left-color: #1e3a2f;
  background-color: #eef2e4;
}

.refund-status-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 20rpx;
  margin-bottom: 12rpx;
}

.refund-status-title {
  flex: 1;
  min-width: 0;
  font-size: 28rpx;
  font-weight: 700;
  color: #1e3a2f;
  word-break: break-word;
}

.refund-status-amount {
  flex-shrink: 0;
  font-size: 28rpx;
  font-weight: 700;
  color: #1e3a2f;
}

.refund-status-row {
  display: block;
  margin-top: 8rpx;
  font-size: 24rpx;
  color: #1e3a2f;
  word-break: break-word;
}

.settlement-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 20rpx;
  margin-bottom: 12rpx;
}

.settlement-title {
  flex: 1;
  min-width: 0;
  font-size: 28rpx;
  font-weight: 700;
  color: #26261f;
  word-break: break-word;
}

.settlement-status {
  flex-shrink: 0;
  padding: 4rpx 14rpx;
  border-radius: 999rpx;
  background-color: rgba(251, 252, 247, 0.6);
  font-size: 20rpx;
  color: #26261f;
}

.settlement-desc {
  display: block;
  font-size: 24rpx;
  line-height: 1.5;
  color: #26261f;
}

.settlement-metrics {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 12rpx;
  margin-top: 18rpx;
}

.settlement-metric {
  min-width: 0;
  padding: 14rpx 10rpx;
  border-radius: 8rpx;
  background-color: rgba(251, 252, 247, 0.6);
  text-align: center;
}

.metric-label {
  display: block;
  font-size: 20rpx;
  color: #6b6653;
  margin-bottom: 6rpx;
}

.metric-value {
  display: block;
  font-size: 24rpx;
  font-weight: 600;
  color: #26261f;
}

.settlement-adjustments {
  margin-top: 18rpx;
  display: flex;
  flex-direction: column;
  gap: 12rpx;
}

.settlement-adjustment-row {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16rpx;
  padding: 14rpx 12rpx;
  border-radius: 8rpx;
  background-color: rgba(251, 252, 247, 0.6);
}

.adjustment-main {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 6rpx;
}

.adjustment-reason {
  font-size: 24rpx;
  line-height: 1.45;
  color: #26261f;
  word-break: break-word;
}

.adjustment-status {
  font-size: 20rpx;
  color: #6b6653;
}

.adjustment-amount {
  flex-shrink: 0;
  font-size: 24rpx;
  font-weight: 700;
  white-space: nowrap;
}

.adjustment-amount.positive {
  color: #b4553f;
}

.adjustment-amount.negative {
  color: #8a6b33;
}

.btn-copy {
  height: 48rpx;
  line-height: 48rpx;
  padding: 0 20rpx;
  background-color: #f0f3e9;
  color: #26261f;
  border-radius: 999rpx;
  font-size: 20rpx;
  border: none;
}

.btn-copy-address {
  height: 48rpx;
  line-height: 48rpx;
  padding: 0 20rpx;
  background-color: #f0f3e9;
  color: #26261f;
  border-radius: 999rpx;
  font-size: 20rpx;
  border: none;
  flex-shrink: 0;
}

.btn-edit-secondary {
  background-color: #fbfcf7;
  color: #b08d4f;
  border: 1rpx solid #1e3a2f;
}

.address-empty-text,
.address-lock-hint,
.date-lock-hint {
  font-size: 24rpx;
  color: #6b6653;
  line-height: 1.5;
}

.address-action-btn {
  min-width: 180rpx;
  height: 64rpx;
  padding: 0 24rpx;
  border-radius: 999rpx;
  font-size: 24rpx;
  border: none;
  display: flex;
  align-items: center;
  justify-content: center;
}

.address-action-btn.primary {
  background-color: #1e3a2f;
  color: #f3eddd;
}

.address-action-btn.secondary {
  background-color: #fbfcf7;
  color: #1e3a2f;
  border: 1rpx solid #1e3a2f;
}

.address-action-btn.full {
  width: 100%;
  margin-top: 20rpx;
}

.address-action-btn::after {
  border: none;
}

.address-modal-mask {
  position: fixed;
  top: 0;
  right: 0;
  bottom: 0;
  left: 0;
  z-index: 120;
  background-color: rgba(0, 0, 0, 0.45);
  display: flex;
  align-items: flex-end;
}

.address-modal-panel {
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

.address-modal-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 28rpx;
}

.address-modal-title {
  font-size: 28rpx;
  font-weight: 600;
  color: #26261f;
}

.address-modal-close {
  width: 56rpx;
  height: 56rpx;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 44rpx;
  color: #6b6653;
}

.address-modal-loading,
.address-modal-empty {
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

.address-select-item {
  padding: 24rpx;
  border-radius: 12rpx;
  border: 2rpx solid #e3e6d4;
}

.address-select-header {
  display: flex;
  align-items: center;
  gap: 16rpx;
  margin-bottom: 10rpx;
}

.address-recipient-name {
  font-size: 28rpx;
  font-weight: 500;
  color: #26261f;
}

.address-recipient-phone,
.address-select-text {
  font-size: 24rpx;
  color: #26261f;
  line-height: 1.6;
}

.address-default-tag {
  padding: 2rpx 10rpx;
  border-radius: 8rpx;
  background-color: #eef2e4;
  color: #b08d4f;
  font-size: 20rpx;
}

.address-form-item {
  margin-bottom: 24rpx;
}

.address-form-label {
  display: block;
  margin-bottom: 12rpx;
  font-size: 24rpx;
  color: #26261f;
  font-weight: 500;
}

.address-form-input,
.address-form-picker,
.address-form-textarea {
  width: 100%;
  box-sizing: border-box;
  border: 2rpx solid #e3e6d4;
  border-radius: 8rpx;
  background-color: #fbfcf7;
  font-size: 28rpx;
  color: #26261f;
}

.address-form-input,
.address-form-picker {
  height: 76rpx;
  padding: 0 20rpx;
}

.address-form-picker {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.address-form-textarea {
  min-height: 150rpx;
  padding: 18rpx 20rpx;
}

.address-form-placeholder,
.address-picker-arrow {
  color: #6b6653;
}

.address-form-switch-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin: 12rpx 0 28rpx;
}

.compact-switch-wrap {
  width: 88rpx;
  height: 52rpx;
  display: flex;
  align-items: center;
  justify-content: flex-end;
  overflow: visible;
}

.compact-switch {
  transform: scale(0.72);
  transform-origin: right center;
}

.address-save-btn {
  width: 100%;
  height: 64rpx;
  line-height: 64rpx;
  border-radius: 999rpx;
  background-color: #1e3a2f;
  color: #f3eddd;
  font-size: 28rpx;
  border: none;
}

.address-save-btn::after {
  border: none;
}

/* 商品明细 */
.dog-group {
  margin-bottom: 24rpx;
  padding-bottom: 24rpx;
  border-bottom: 1rpx solid #e3e6d4;
}

.dog-group:last-child {
  margin-bottom: 0;
  padding-bottom: 0;
  border-bottom: none;
}

/* 狗狗信息卡片 */
.dog-info {
  display: flex;
  align-items: center;
  gap: 8rpx;
  flex-wrap: wrap;
}

.dog-name {
  font-size: 28rpx;
  font-weight: bold;
  color: #26261f;
}

.dog-gender {
  font-size: 20rpx;
  font-weight: normal;
  padding: 2rpx 8rpx;
  border-radius: 8rpx;
  color: #26261f;
  background-color: #f0f3e9;
}

.dog-divider {
  font-size: 20rpx;
  color: #6b6653;
  margin: 0 4rpx;
}

.dog-detail {
  font-size: 24rpx;
  color: #26261f;
}

.order-item-card {
  background-color: #fbfcf7;
  border-radius: 12rpx;
  padding: 20rpx;
  margin-bottom: 16rpx;
}

.order-item-card:last-child {
  margin-bottom: 0;
}

/* 第1层：食谱基本信息 */
.item-header {
  display: flex;
  align-items: center;
  gap: 12rpx;
  flex-wrap: wrap;
}

.recipe-name {
  font-size: 28rpx;
  font-weight: 500;
  color: #26261f;
  flex-shrink: 0;
}

.recipe-version,
.nutrition-standard {
  font-size: 20rpx;
  padding: 4rpx 10rpx;
  border-radius: 8rpx;
  flex-shrink: 0;
}

.recipe-version {
  color: #26261f;
  background-color: #f0f3e9;
}

.nutrition-standard {
  color: #b08d4f;
  background-color: #eef2e4;
}

/* 第2层：订购信息 */
.package-info-card {
  padding: 16rpx;
  background-color: #f6efe0;
  border-radius: 8rpx;
  margin-bottom: 16rpx;
  border-left: 3rpx solid #b08d4f;
}

.package-row {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  margin-bottom: 12rpx;
  gap: 16rpx;
}

.package-row:last-child {
  margin-bottom: 0;
}

.package-label {
  font-size: 24rpx;
  color: #26261f;
}

.package-value {
  font-size: 24rpx;
  color: #26261f;
  font-weight: 500;
  min-width: 0;
  flex: 1;
  word-break: break-all;
  overflow-wrap: anywhere;
  text-align: right;
}

.package-value.price {
  color: #b4553f;
  font-weight: bold;
  font-size: 28rpx;
}

/* 原料清单 */
.ingredients-section {
  margin-top: 22rpx;
}

.ing-bar {
  display: flex;
  align-items: center;
  gap: 10rpx;
  padding: 20rpx 22rpx;
  border-radius: 18rpx;
  background-color: #f2f4e9;
  border: 1rpx solid #eaeddf;
}

.ing-bar:active {
  background-color: #edf0e2;
}

.ing-title {
  font-size: 26rpx;
  font-weight: 700;
  color: #26261f;
}

.ing-count {
  font-size: 21rpx;
  color: #968f6d;
}

.ing-pill {
  padding: 4rpx 14rpx;
  border-radius: 999rpx;
  background-color: #e5efe4;
  color: #2f6b4f;
  font-size: 19rpx;
  font-weight: 700;
  line-height: 1.6;
}

.ing-pill.pending {
  background-color: #f2f4ea;
  color: #8a8a70;
}

.ing-toggle {
  margin-left: auto;
  font-size: 22rpx;
  font-weight: 700;
  color: #b08d4f;
}

.ingredients-content {
  padding: 4rpx 0 0;
}

.procurement-note {
  display: block;
  margin: 14rpx 0 2rpx;
  font-size: 20rpx;
  line-height: 1.5;
  color: #9a9a86;
}

.expand-hint {
  padding: 12rpx 16rpx;
  text-align: center;
  background-color: #fbfcf7;
  border-radius: 8rpx;
}

.hint-text {
  font-size: 20rpx;
  color: #6b6653;
}

.ingredient-category {
  margin-bottom: 18rpx;
  display: grid;
  grid-template-columns: 1fr 1fr;
  column-gap: 16rpx;
}

.ingredient-category:last-child {
  margin-bottom: 0;
}

.category-title {
  grid-column: 1 / -1;
  display: inline-block;
  justify-self: start;
  font-size: 20rpx;
  font-weight: 700;
  color: #8a6b33;
  background: #f6efe0;
  border-radius: 8rpx;
  padding: 2rpx 12rpx;
  margin-bottom: 10rpx;
}

.ingredient-item {
  font-size: 20rpx;
  color: #26261f;
  line-height: 34rpx;
  padding: 3rpx 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  border-radius: 8rpx;
  transition: background-color 0.2s;
}

.ingredient-item:active {
  background-color: #f0f3e9;
}

.ingredient-text {
  word-break: break-all;
}


.aftersale-section {
  margin-bottom: 20rpx;
}

.aftersale-buttons {
  display: flex;
  gap: 16rpx;
}

.btn-aftersale {
  flex: 1;
  height: 64rpx;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 0 16rpx;
  background-color: #fbfcf7;
  border-radius: 999rpx;
  border: 1rpx solid #1e3a2f;
}

.btn-aftersale .btn-text {
  font-size: 24rpx;
  color: #1e3a2f;
}

/* 评价及建议 */
.review-section {
  margin-bottom: 20rpx;
}

.review-rating {
  display: flex;
  align-items: center;
  margin-bottom: 24rpx;
}

.rating-label {
  font-size: 28rpx;
  color: #26261f;
  margin-right: 16rpx;
}

.star-rating {
  display: flex;
  gap: 8rpx;
}

.star {
  font-size: 48rpx;
  color: #6b6653;
}

.star.active {
  color: #8a6b33;
}

.review-content {
  margin-bottom: 24rpx;
}

.content-label {
  font-size: 28rpx;
  color: #26261f;
  display: block;
  margin-bottom: 12rpx;
}

.review-textarea {
  width: 100%;
  min-height: 200rpx;
  padding: 16rpx;
  background-color: #fbfcf7;
  border-radius: 8rpx;
  font-size: 28rpx;
  color: #26261f;
  border: 1rpx solid #e3e6d4;
}

.char-count {
  text-align: right;
  font-size: 24rpx;
  color: #6b6653;
  margin-top: 8rpx;
}

.review-images {
  margin-bottom: 24rpx;
}

.images-label {
  font-size: 28rpx;
  color: #26261f;
  display: block;
  margin-bottom: 12rpx;
}

.image-upload {
  display: flex;
  flex-wrap: wrap;
  gap: 16rpx;
}

.image-item {
  position: relative;
  width: 160rpx;
  height: 160rpx;
}

.uploaded-image {
  width: 100%;
  height: 100%;
  border-radius: 8rpx;
}

.btn-remove-image {
  position: absolute;
  top: -8rpx;
  right: -8rpx;
  width: 40rpx;
  height: 40rpx;
  background-color: rgba(0, 0, 0, 0.6);
  border-radius: 50%;
  display: flex;
  align-items: center;
  justify-content: center;
  color: #f3eddd;
  font-size: 28rpx;
  line-height: 1;
}

.btn-add-image {
  width: 160rpx;
  height: 160rpx;
  background-color: #fbfcf7;
  border: 2rpx dashed #e3e6d4;
  border-radius: 8rpx;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
}

.add-icon {
  font-size: 60rpx;
  color: #6b6653;
  line-height: 1;
}

.add-text {
  font-size: 20rpx;
  color: #6b6653;
  margin-top: 8rpx;
}

.image-hint {
  font-size: 24rpx;
  color: #6b6653;
  margin-top: 8rpx;
  display: block;
}

.btn-submit-review {
  width: 100%;
  height: 88rpx;
  line-height: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  box-sizing: border-box;
  background-color: #1e3a2f;
  color: #f3eddd;
  border-radius: 999rpx;
  font-size: 28rpx;
  border: none;
}

/* 物流信息 */
.transaction-id,
.tracking-number {
  font-family: monospace;
  font-size: 24rpx;
  word-break: break-all;
}

/* 支付方式提示 */
.payment-guide-section {
  background-color: #fbfcf7;
  border: 1rpx solid #e5e8d4;
  border-radius: 24rpx;
  box-shadow: 0 8rpx 24rpx rgba(30, 46, 36, 0.05);
  padding: 24rpx;
  margin-bottom: 20rpx;
}

.payment-guide-card {
  padding: 24rpx;
  background: linear-gradient(135deg, #eef2e4 0%, #e2e8d4 100%);
  border-radius: 12rpx;
  border-left: 4rpx solid #1e3a2f;
}

.guide-header {
  display: flex;
  align-items: center;
  gap: 12rpx;
  margin-bottom: 20rpx;
}

.guide-icon {
  font-size: 28rpx;
}

.guide-title {
  font-size: 28rpx;
  font-weight: bold;
  color: #b08d4f;
}

.order-amount-info {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 16rpx;
  background-color: #fbfcf7;
  border-radius: 8rpx;
  margin-bottom: 20rpx;
}

.amount-label {
  font-size: 24rpx;
  color: #26261f;
}

.amount-value {
  font-size: 34rpx;
  font-weight: bold;
  color: #b4553f;
}

.payment-deadline-card {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 16rpx;
  background-color: #fbfcf7;
  border-radius: 8rpx;
  margin-bottom: 16rpx;
}

.deadline-label {
  font-size: 24rpx;
  color: #26261f;
}

.deadline-value {
  font-size: 34rpx;
  font-weight: 700;
  color: #b4553f;
  font-family: monospace;
}

.guide-steps {
  margin-bottom: 24rpx;
}

.step-item {
  display: flex;
  align-items: flex-start;
  gap: 12rpx;
  margin-bottom: 16rpx;
}

.step-item:last-child {
  margin-bottom: 0;
}

.step-number {
  width: 36rpx;
  height: 36rpx;
  line-height: 36rpx;
  text-align: center;
  background-color: #1e3a2f;
  color: #f3eddd;
  border-radius: 50%;
  font-size: 20rpx;
  font-weight: bold;
  flex-shrink: 0;
}

.step-text {
  flex: 1;
  font-size: 24rpx;
  color: #26261f;
  line-height: 36rpx;
}

.wechat-contact,
.order-id-copy {
  display: flex;
  align-items: center;
  gap: 12rpx;
  padding: 16rpx;
  background-color: #fbfcf7;
  border-radius: 8rpx;
  margin-bottom: 16rpx;
}

.contact-label,
.order-id-label {
  font-size: 24rpx;
  color: #26261f;
}

.contact-value,
.order-id-value {
  flex: 1;
  font-size: 24rpx;
  color: #b08d4f;
  font-weight: bold;
  font-family: monospace;
}

.btn-copy-wechat,
.btn-copy-order-id {
  height: 48rpx;
  line-height: 48rpx;
  padding: 0 20rpx;
  background-color: #f0f3e9;
  color: #26261f;
  border-radius: 999rpx;
  font-size: 20rpx;
  border: none;
}

.payment-tip {
  display: flex;
  align-items: center;
  gap: 8rpx;
  padding: 12rpx;
  background-color: #f6efe0;
  border-radius: 8rpx;
}

.tip-icon {
  font-size: 28rpx;
}

.tip-text {
  flex: 1;
  font-size: 24rpx;
  color: #8a6b33;
  line-height: 1.5;
}

/* 原料照片样式 */
.production-photos-section {
  margin-bottom: 20rpx;
}

.production-photos {
  padding: 16rpx;
  background-color: #fbfcf7;
  border-radius: 12rpx;
}

.photos-grid {
  display: flex;
  flex-wrap: wrap;
  gap: 12rpx;
  margin-bottom: 12rpx;
}

.production-photo-item {
  width: 220rpx;
  height: 220rpx;
  border-radius: 8rpx;
}

.photos-hint {
  font-size: 24rpx;
  color: #6b6653;
  text-align: center;
  padding-top: 8rpx;
}

.photos-time {
  font-size: 24rpx;
  color: #6b6653;
  font-weight: normal;
  margin-left: auto;
}

/* 分享按钮样式 */
.section-title-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 20rpx;
}

.section-title-left {
  display: flex;
  align-items: center;
  gap: 16rpx;
}

.section-title-text {
  font-size: 28rpx;
  font-weight: bold;
  color: #26261f;
}

.btn-share-photos {
  height: 48rpx;
  line-height: 48rpx;
  padding: 0 20rpx;
  background-color: #fbfcf7;
  color: #1e3a2f;
  font-size: 20rpx;
  border-radius: 999rpx;
  border: 1rpx solid #e3e6d4;
}

.btn-share-photos::after {
  border: none;
}

/* ===== 首屏主卡（2026-10-30）===== */
.hero-section {
  padding: 28rpx 24rpx;
}

.hero-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16rpx;
}

.hero-kind {
  display: inline-flex;
  align-items: center;
  gap: 8rpx;
  font-size: 20rpx;
  font-weight: 700;
  color: #1e3a2f;
}

.hero-kind-dot {
  width: 10rpx;
  height: 10rpx;
  border-radius: 999rpx;
  background: #1e3a2f;
}

.hero-status {
  font-size: 24rpx;
  font-weight: 700;
}

.hero-title {
  display: block;
  margin-top: 14rpx;
  font-size: 34rpx;
  font-weight: 700;
  line-height: 1.35;
  color: #26261f;
}

.hero-meta {
  display: block;
  margin-top: 6rpx;
  font-size: 20rpx;
  color: #6b6653;
}

.hero-progress {
  margin: 26rpx 0 10rpx;
}

.hero-eta {
  margin-top: 10rpx;
  padding: 14rpx 18rpx;
  border-radius: 12rpx;
  background: #f6efe0;
}

.hero-eta__text {
  font-size: 20rpx;
  line-height: 1.4;
  color: #8a6b33;
}

.hero-price-row {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  margin-top: 18rpx;
}

.hero-price-label {
  font-size: 24rpx;
  color: #6b6653;
}

.hero-price-value {
  font-size: 34rpx;
  font-weight: 800;
  color: #b4553f;
}

.hero-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16rpx;
  margin-top: 16rpx;
  padding-top: 14rpx;
  border-top: 1rpx solid #e3e6d4;
}

.hero-no {
  font-size: 20rpx;
  color: #6b6653;
}

.hero-no__copy {
  margin-left: 8rpx;
  padding: 2rpx 10rpx;
  border-radius: 8rpx;
  border: 1rpx solid #e3e6d4;
  font-size: 20rpx;
  color: #6b6653;
}

.hero-time {
  font-size: 20rpx;
  color: #6b6653;
}

/* ===== 收货地址操作：一行胶囊（2026-10-31）===== */
.address-content {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 10rpx;
}

.address-actions {
  display: flex;
  flex-direction: row;
  flex-wrap: wrap;
  gap: 12rpx;
}

.btn-copy-address,
.btn-edit {
  height: 48rpx;
  line-height: 48rpx;
  padding: 0 20rpx;
  margin: 0;
  border-radius: 999rpx;
  font-size: 20rpx;
  background: #eef2e4;
  color: #26261f;
  border: none;
}

.btn-edit-secondary {
  background: #f6efe0;
  color: #8a6b33;
}

/* ===== 实际采购披露（2026-11-02） ===== */
.ingredient-category--disclosed {
  grid-template-columns: 1fr;
}

.ingredient-item--disclosed {
  overflow: visible;
  white-space: normal;
  text-overflow: clip;
  padding: 8rpx 0;
}

.procurement-line {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8rpx;
  margin-top: 8rpx;
}

.procurement-tag {
  flex: none;
  padding: 2rpx 10rpx;
  border-radius: 999rpx;
  background-color: #eef3ea;
  color: #2f6b4f;
  font-size: 18rpx;
  font-weight: 700;
  line-height: 1.6;
}

.procurement-tag.inventory {
  background-color: #f6efe0;
  color: #8a6b33;
}

.procurement-chip {
  padding: 3rpx 10rpx;
  border-radius: 8rpx;
  background-color: #f4f6ec;
  color: #6b6653;
  font-size: 20rpx;
  line-height: 1.45;
  word-break: break-all;
}

.procurement-date {
  width: 100%;
  color: #968f6d;
  font-size: 19rpx;
  line-height: 1.5;
}

/* ===== 2026-11-03 订单详情信息架构改版 ===== */

/* 物流并入收货与配送 */
.logistics-inline {
  margin-top: 20rpx;
  padding: 20rpx 22rpx;
  border-radius: 16rpx;
  background: #f7f9f1;
  border: 1rpx solid #e9edda;
}

.logistics-head {
  display: flex;
  align-items: center;
  gap: 12rpx;
}

.logistics-title {
  font-size: 24rpx;
  font-weight: 700;
  color: #2f4f3d;
}

.logistics-status {
  font-size: 20rpx;
  color: #7a8a6a;
}

.logistics-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14rpx;
  margin-top: 10rpx;
}

.logistics-no {
  flex: 1;
  min-width: 0;
  font-size: 24rpx;
  color: #26261f;
  letter-spacing: 0.4rpx;
  word-break: break-all;
}

.logistics-actions {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  gap: 10rpx;
}

.btn-track-logistics {
  margin: 0;
  padding: 4rpx 16rpx;
  border-radius: 8rpx;
  border: 1rpx solid #2f4f3d;
  background: #2f4f3d;
  color: #ffffff;
  font-size: 20rpx;
  line-height: 1.5;
}

.btn-track-logistics::after {
  border: none;
}

.btn-copy-tracking {
  margin: 0;
  padding: 4rpx 14rpx;
  border-radius: 8rpx;
  border: 1rpx solid #dfe3d0;
  background: #ffffff;
  color: #2f4f3d;
  font-size: 20rpx;
  line-height: 1.5;
}

.btn-copy-tracking::after {
  border: none;
}

.logistics-time {
  margin-top: 8rpx;
  font-size: 20rpx;
  color: #9a9a86;
}

/* 原料清单新排版 */
.ingredient-group {
  margin-top: 8rpx;
}

.category-title {
  display: flex;
  align-items: center;
  gap: 12rpx;
  width: 100%;
  margin: 18rpx 0 2rpx;
  padding: 0;
  background: transparent;
  color: #7a7a66;
  font-size: 21rpx;
  font-weight: 700;
}

.category-title::after {
  content: '';
  flex: 1;
  height: 1rpx;
  background: #eef0e4;
}

.ingredient-item.proc-row {
  display: block;
  padding: 18rpx 0;
  border-bottom: 1rpx solid #f3f4ec;
  border-radius: 0;
  white-space: normal;
  overflow: visible;
  text-overflow: clip;
  line-height: 1.4;
}

.ingredient-item.proc-row:last-child {
  border-bottom: 0;
}

.proc-top {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 16rpx;
}

.proc-name {
  font-size: 26rpx;
  font-weight: 600;
  color: #26261f;
}

.proc-amount {
  font-size: 24rpx;
  font-weight: 500;
  color: #26261f;
  white-space: nowrap;
}

.proc-meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8rpx;
  margin-top: 8rpx;
  font-size: 21rpx;
  color: #7d7d6a;
  line-height: 1.5;
}

.proc-tag {
  flex: none;
  padding: 2rpx 10rpx;
  border-radius: 999rpx;
  background: #eaf2e3;
  color: #2f6b4f;
  font-size: 18rpx;
  font-weight: 700;
  line-height: 1.6;
}

.proc-tag.inventory {
  background: #f6efe0;
  color: #8a6b33;
}

.proc-text {
  word-break: break-all;
}

.proc-dot {
  color: #c6c8b8;
}

.proc-tag.ref {
  background: #f0f0e8;
  color: #6f6d5c;
}

/* 食用与保存 */
.storage-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 16rpx;
  margin-top: 16rpx;
}

.storage-card {
  padding: 18rpx 20rpx;
  border-radius: 14rpx;
  background: #f7f9f1;
  border: 1rpx solid #edf0e2;
}

.storage-title {
  display: block;
  font-size: 21rpx;
  font-weight: 700;
  color: #2f4f3d;
}

.storage-desc {
  display: block;
  margin-top: 8rpx;
  font-size: 21rpx;
  line-height: 1.55;
  color: #55554a;
}

.cooking-card {
  margin-top: 16rpx;
  padding: 20rpx;
  border-radius: 14rpx;
  background: #f7f9f1;
  border: 1rpx solid #edf0e2;
}

.cooking-head {
  display: flex;
  align-items: center;
  gap: 12rpx;
}

.cooking-title {
  font-size: 21rpx;
  font-weight: 700;
  color: #2f4f3d;
}

.cooking-warn {
  padding: 3rpx 10rpx;
  border-radius: 6rpx;
  background: #f7e9e3;
  border: 1rpx solid rgba(180, 85, 63, 0.35);
  color: #b4553f;
  font-size: 20rpx;
  font-weight: 700;
}

.cooking-weight {
  margin-left: auto;
  font-size: 19rpx;
  color: #9a9a86;
}

.cooking-row {
  display: flex;
  align-items: baseline;
  gap: 12rpx;
  margin-top: 14rpx;
  font-size: 21rpx;
  line-height: 1.5;
}

.cooking-method {
  flex: none;
  width: 110rpx;
  font-weight: 700;
  color: #26261f;
}

.cooking-time {
  flex: none;
  width: 150rpx;
  font-weight: 700;
  color: #2f4f3d;
}

.cooking-desc {
  flex: 1;
  color: #55554a;
}

.cooking-overlimit {
  margin-top: 14rpx;
  font-size: 21rpx;
  line-height: 1.55;
  color: #55554a;
}

.cooking-judge {
  margin-top: 16rpx;
  padding-top: 14rpx;
  border-top: 1rpx dashed #dfe3d0;
  font-size: 20rpx;
  line-height: 1.6;
  color: #7d7d6a;
}

/* 售后与客服 */
.damage-note {
  margin-top: 14rpx;
  padding: 16rpx 18rpx;
  border-radius: 12rpx;
  background: #f6efe0;
  border: 1rpx solid rgba(176, 141, 79, 0.4);
  color: #8a6b33;
  font-size: 21rpx;
  line-height: 1.55;
}

.aftersale-buttons {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 20rpx;
  margin-top: 16rpx;
}

.btn-aftersale {
  width: 100%;
}

.btn-contact {
  grid-column: 1 / -1;
  width: 100%;
}

/* ===== 商品卡对齐原型（2026-11-03） ===== */
.item-header {
  align-items: flex-start;
}

.product-head-info {
  flex: 1;
  min-width: 0;
}

.product-title-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10rpx;
}

.product-sub {
  display: block;
  margin-top: 8rpx;
  font-size: 22rpx;
  color: #6b6653;
}

.product-unit-price {
  display: block;
  margin-top: 6rpx;
  font-size: 24rpx;
  font-weight: 700;
  color: #26261f;
}

.order-note-card {
  display: flex;
  flex-direction: column;
  gap: 8rpx;
}

.order-note-card-label {
  font-size: 22rpx;
  font-weight: 700;
  color: #2f4f3d;
}

.order-note-card-text {
  font-size: 23rpx;
  line-height: 1.6;
  color: #55554a;
}

/* 拆包后的多包裹列表（2026-11-07） */
.logistics-pkg { display: flex; flex-direction: column; flex: 1; min-width: 0; }
.logistics-pkg-label { font-size: 22rpx; color: #909399; }
/* 试吃装 16:9 菜品勾选复购 / 去定制 */
.tasting-dishes-card {
  margin-top: 20rpx;
  padding: 20rpx;
  background: #f8faf5;
  border-radius: 16rpx;
}

.tasting-dishes-head {
  margin-bottom: 14rpx;
}

.tasting-dishes-title {
  font-size: 24rpx;
  color: #5b635a;
}

.tasting-dish-row {
  display: flex;
  align-items: center;
  gap: 14rpx;
  padding: 14rpx 0;
  border-top: 1rpx solid #ebeede;
}

.tasting-dish-row.disabled {
  opacity: 0.55;
}

.dish-checkbox {
  width: 36rpx;
  height: 36rpx;
  border-radius: 8rpx;
  border: 2rpx solid #b7bfb3;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 22rpx;
  color: #ffffff;
  flex-shrink: 0;
}

.dish-checkbox.checked {
  background: #1e3a2f;
  border-color: #1e3a2f;
}

.dish-checkbox.disabled {
  background: #e5e7e1;
  border-color: #d0d4cb;
}

.tasting-dish-thumb-wrap {
  width: 128rpx;
  aspect-ratio: 16 / 9;
  border-radius: 8rpx;
  overflow: hidden;
  background: #e6eae0;
  flex-shrink: 0;
}

.tasting-dish-thumb {
  width: 100%;
  height: 100%;
  display: block;
}

.tasting-dish-info {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 4rpx;
}

.tasting-dish-name {
  font-size: 26rpx;
  font-weight: 600;
  color: #1e3a2f;
}

.tasting-dish-spec {
  font-size: 22rpx;
  color: #8a8f86;
}

.tasting-dish-off {
  font-size: 22rpx;
  color: #a65242;
}

.dish-book-btn {
  padding: 10rpx 24rpx;
  border-radius: 28rpx;
  border: 2rpx solid #1e3a2f;
  color: #1e3a2f;
  font-size: 24rpx;
  font-weight: 600;
  flex-shrink: 0;
}

.dish-off-pill {
  font-size: 22rpx;
  color: #999;
  flex-shrink: 0;
}

.tasting-pick-bar {
  margin-top: 18rpx;
  padding-top: 16rpx;
  border-top: 1rpx solid #e6eae0;
  display: flex;
  gap: 14rpx;
}

.pick-btn-ghost {
  flex: 1;
  text-align: center;
  padding: 18rpx 12rpx;
  border-radius: 36rpx;
  border: 2rpx solid #1e3a2f;
  color: #1e3a2f;
  font-size: 26rpx;
  font-weight: 600;
}

.pick-btn-primary {
  flex: 1;
  text-align: center;
  padding: 18rpx 12rpx;
  border-radius: 36rpx;
  background: #1e3a2f;
  color: #ffffff;
  font-size: 26rpx;
  font-weight: 600;
}

.hero-kind-wrap {
  display: flex;
  align-items: center;
  gap: 10rpx;
}

.hero-tasting-tag {
  padding: 2rpx 14rpx;
  border-radius: 999rpx;
  font-size: 20rpx;
  font-weight: 700;
  color: #7a5c28;
  background: #f6efe0;
  border: 1rpx solid #e5d2a6;
}

.hero-self-use-tag {
  padding: 2rpx 14rpx;
  border-radius: 999rpx;
  font-size: 20rpx;
  font-weight: 700;
  color: #0f766e;
  background: #ccfbf1;
  border: 1rpx solid #5eead4;
}

.recipe-discount-pill {
  padding: 2rpx 12rpx;
  border-radius: 999rpx;
  font-size: 20rpx;
  font-weight: 600;
  color: #b45309;
  background: #fef3c7;
}
</style>
