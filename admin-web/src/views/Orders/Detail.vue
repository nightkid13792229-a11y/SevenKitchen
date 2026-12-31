<template>
  <div class="order-detail-page" :class="{ 'is-drawer': drawerMode }">
    <div v-if="drawerMode" class="drawer-sticky-header">
      <div class="drawer-title-group">
        <span class="page-title">鲜食订单 #{{ orderId }}</span>
        <el-tag v-if="order?.isSelfUse" size="small" effect="plain" class="self-use-tag">
          自用
        </el-tag>
        <el-tag v-if="order" :type="getStatusType(order)" size="small">
          {{ getStatusText(order) }}
        </el-tag>
      </div>
      <div class="drawer-header-actions">
        <el-button size="small" :loading="loading" @click="reloadAll">刷新</el-button>
        <el-button
          size="small"
          type="primary"
          plain
          @click="emit('open-full', orderId)"
        >
          完整页打开 ↗
        </el-button>
        <el-button size="small" @click="emit('close')">关闭</el-button>
      </div>
    </div>
    <el-page-header v-else @back="goBack" title="返回">
      <template #content>
        <div class="drawer-title-group">
          <span class="page-title">订单详情 #{{ orderId }}</span>
          <el-tag v-if="order?.isSelfUse" size="small" effect="plain" class="self-use-tag">
            自用
          </el-tag>
        </div>
      </template>
    </el-page-header>

    <div v-if="loading" class="loading-container">
      <el-skeleton :rows="10" animated />
    </div>

    <div v-else-if="order" class="detail-content">
      <!-- 订单状态进度条 -->
      <el-card class="status-card" shadow="never">
        <el-steps :active="getStepActive()" align-center finish-status="success">
          <el-step title="已付款" :description="order.paidAt ? formatTime(order.paidAt) : ''" />
          <el-step title="生产中" :description="getProductionDescription()" />
          <el-step title="急冻中待发货" />
          <el-step
            title="已发货"
            :description="order.shippedAt ? formatTime(order.shippedAt) : ''"
          />
          <el-step
            title="已完成"
            :description="order.completedAt ? formatTime(order.completedAt) : ''"
          />
        </el-steps>
      </el-card>

      <!-- 基本信息 -->
      <el-card class="info-card" shadow="never">
        <template #header>
          <span class="card-title">基本信息</span>
        </template>
        <el-descriptions :column="2" border>
          <el-descriptions-item label="订单号" :span="2">
            {{ order.id }}
          </el-descriptions-item>
          <el-descriptions-item label="订单类型">
            <el-tag :type="orderTypeTagType(order.type)">
              {{ orderTypeLabel(order.type) }}
            </el-tag>
            <el-tag
              v-if="order.isSelfUse"
              size="small"
              effect="plain"
              class="self-use-tag"
              style="margin-left: 6px"
            >
              内部自用
            </el-tag>
          </el-descriptions-item>
          <el-descriptions-item label="订单状态">
            <el-tag :type="getStatusType(order)">
              {{ getStatusText(order) }}
            </el-tag>
            <span
              v-if="order.isSelfUse && order.status === OrderStatusEnum.COMPLETED"
              class="self-use-completed-note"
            >
              制作完工已自动完成（内部自用）
            </span>
          </el-descriptions-item>
          <el-descriptions-item label="创建时间" :span="2">
            {{ formatTime(order.createdAt) }}
          </el-descriptions-item>
          <el-descriptions-item label="目标生产日期">
            {{ order.targetProductionDate ? formatDate(order.targetProductionDate) : '未设置' }}
          </el-descriptions-item>
          <el-descriptions-item label="支付方式">
            {{ getPaymentMethodText(order.paymentMethod) }}
          </el-descriptions-item>
          <el-descriptions-item v-if="order.cancelledAt" label="取消时间" :span="2">
            {{ formatTime(order.cancelledAt) }}
          </el-descriptions-item>
          <el-descriptions-item v-if="order.cancellationReason" :label="isRefundedOrder(order) ? '退款说明' : '取消原因'" :span="2">
            {{ order.cancellationReason }}
          </el-descriptions-item>
          <el-descriptions-item v-if="order.cancelledBy" label="取消操作者">
            {{ getCancelledByText(order.cancelledBy) }}
          </el-descriptions-item>
          <el-descriptions-item v-if="order.remakeFromOrderId" label="来源售后原单" :span="2">
            <router-link :to="`/orders/${order.remakeFromOrderId}`" style="color: #1677ff; font-weight: 600;">
              {{ order.remakeFromOrderNo || order.remakeFromOrderId }}
            </router-link>
          </el-descriptions-item>
          <el-descriptions-item
            v-if="order.remakeOrders && order.remakeOrders.length > 0"
            label="关联重做单"
            :span="2"
          >
            <div style="display: flex; flex-direction: column; gap: 6px;">
              <div
                v-for="remake in order.remakeOrders"
                :key="remake.id"
                style="display: flex; align-items: center; gap: 8px; flex-wrap: wrap;"
              >
                <router-link :to="`/orders/${remake.id}`" style="color: #1677ff; font-weight: 600;">
                  {{ remake.orderNo || remake.id }}
                </router-link>
                <el-tag size="small" type="info">{{ remake.status }}</el-tag>
                <span style="font-size: 12px; color: #606266;">
                  {{ formatRemakeDishesLabel(remake.remakeSourceOrderItemIds) }}
                </span>
              </div>
            </div>
          </el-descriptions-item>
        </el-descriptions>
      </el-card>

      <!-- 顾客备注：顾客在小程序确认订单页自己填的，客服与制作都要看到。
           与下面的「管理员备注」是两回事，不能混在一起。 -->
      <el-card class="info-card customer-note-card" shadow="never">
        <template #header>
          <span class="card-title">顾客备注</span>
        </template>
        <div v-if="customerNoteText" class="customer-note-text">{{ customerNoteText }}</div>
        <div v-else class="customer-note-empty">顾客未填写备注</div>
        <div class="remark-hint">顾客在下单页填写，只读；内部沟通请用下面的管理员备注。</div>
      </el-card>

      <el-card class="info-card" shadow="never">
        <template #header>
          <div class="card-header-with-action">
            <span class="card-title">管理员备注与制作工艺</span>
            <div class="remark-actions">
              <div v-if="isAdmin" class="sous-vide-inline">
                <span class="sous-vide-label">需要低温慢煮</span>
                <el-switch
                  :model-value="Boolean(order.requiresSousVide)"
                  :loading="savingSousVide"
                  @change="handleToggleSousVide"
                />
              </div>
              <el-tag
                v-else-if="order.requiresSousVide"
                type="warning"
                effect="plain"
                size="small"
              >
                ★ 低温慢煮
              </el-tag>
              <el-button
                :disabled="savingRemark || !remarkDraft.trim()"
                @click="handleClearRemark"
              >
                清空
              </el-button>
              <el-button
                type="primary"
                :loading="savingRemark"
                :disabled="!isRemarkDirty"
                @click="handleSaveRemark"
              >
                保存备注
              </el-button>
            </div>
          </div>
        </template>
        <el-input
          v-model="remarkDraft"
          type="textarea"
          :rows="4"
          maxlength="200"
          show-word-limit
          resize="vertical"
          placeholder="填写给生产制作单的内部备注，例如分装要求、制作顺序、特殊提醒"
        />
        <div class="remark-hint">该备注仅供内部使用，会同步到生产制作单和打印版。</div>
      </el-card>

      <!-- 客户和狗狗信息 -->
      <el-card class="info-card" shadow="never">
        <template #header>
          <span class="card-title">客户和收货信息</span>
        </template>
        <el-descriptions :column="2" border>
          <el-descriptions-item label="客户">
            {{ getCustomerName() }}
          </el-descriptions-item>
          <el-descriptions-item label="联系电话">
            {{ getCustomerPhone() }}
          </el-descriptions-item>
          <el-descriptions-item label="狗狗">
            {{ getDogSummary() }}
          </el-descriptions-item>
          <el-descriptions-item label="收货地址">
            {{ getAddressText() }}
          </el-descriptions-item>
        </el-descriptions>
      </el-card>

      <!-- 支付信息 -->
      <el-card v-if="order.paidAt" class="info-card" shadow="never">
        <template #header>
          <span class="card-title">支付信息</span>
        </template>
        <el-descriptions :column="2" border>
          <el-descriptions-item label="支付方式">
            {{ getPaymentMethodText(order.paymentMethod) }}
          </el-descriptions-item>
          <el-descriptions-item label="支付状态">
            <el-tag
              :type="order.paymentStatus === PaymentStatusEnum.SUCCESS ? 'success' : 'warning'"
            >
              {{ getPaymentStatusText(order.paymentStatus) }}
            </el-tag>
          </el-descriptions-item>
          <el-descriptions-item label="交易单号" :span="2">
            {{ order.transactionId || '-' }}
          </el-descriptions-item>
        </el-descriptions>
      </el-card>

      <!-- 物流信息 -->
      <el-card v-if="order.shippedAt" class="info-card" shadow="never">
        <template #header>
          <div class="card-header-with-action">
            <span class="card-title">物流信息</span>
            <el-button
              v-if="canEditShipping"
              type="primary"
              size="small"
              @click="handleEditShipping"
            >
              修改物流信息
            </el-button>
            <el-button
              v-if="canUploadWechatShipping"
              type="warning"
              size="small"
              :loading="wechatShippingUploading"
              @click="handleUploadWechatShipping"
            >
              微信发货异常重试
            </el-button>
          </div>
        </template>
        <el-descriptions :column="2" border>
          <el-descriptions-item label="快递公司">
            {{ getCarrierName(order.carrierCode) }}
          </el-descriptions-item>
          <el-descriptions-item label="物流单号">
            {{ order.trackingNumber || '-' }}
          </el-descriptions-item>
          <el-descriptions-item label="发货时间" :span="2">
            {{ order.shippedAt ? formatTime(order.shippedAt) : '-' }}
          </el-descriptions-item>
        </el-descriptions>
      </el-card>

      <!-- 商品信息 -->
      <el-card class="info-card" shadow="never">
        <template #header>
          <span class="card-title">商品信息</span>
        </template>
        <el-table :data="order.items" style="width: 100%">
          <el-table-column label="狗狗" width="120">
            <template #default="{ row }">
              {{ row.dog?.name || '-' }}
            </template>
          </el-table-column>
          <el-table-column prop="recipeSnapshot.name" label="食谱名称" min-width="200">
            <template #default="{ row }">
              <div style="display: flex; align-items: center; gap: 6px; flex-wrap: wrap;">
                <span>{{ row.recipeSnapshot?.name || '-' }}</span>
                <el-tag
                  v-if="row.discountTag"
                  size="small"
                  type="warning"
                  effect="light"
                >
                  已享{{ row.discountTag }}
                </el-tag>
                <el-tag
                  v-if="isAftersaleSelectedItem(row.id)"
                  size="small"
                  type="danger"
                >
                  问题食谱
                </el-tag>
                <el-tag
                  v-if="isItemAlreadyRemade(row.id)"
                  size="small"
                  type="info"
                >
                  已安排重做
                </el-tag>
                <el-tag
                  v-if="isItemAlreadyRefunded(row.id)"
                  size="small"
                  type="warning"
                >
                  已退款
                </el-tag>
              </div>
            </template>
          </el-table-column>
          <el-table-column label="实付成交价" width="130" align="right">
            <template #default="{ row }">
              <div v-if="row.itemDisplayTotal !== undefined && row.itemDisplayTotal !== null">
                <div style="font-weight: 600; color: #303133;">
                  ¥{{ Number(row.itemDisplayTotal).toFixed(2) }}
                </div>
                <div
                  v-if="row.itemOriginalTotal && Number(row.itemOriginalTotal) > Number(row.itemDisplayTotal) + 0.005"
                  style="font-size: 12px; color: #909399; text-decoration: line-through;"
                >
                  ¥{{ Number(row.itemOriginalTotal).toFixed(2) }}
                </div>
              </div>
              <span v-else>-</span>
            </template>
          </el-table-column>
          <el-table-column label="版本号" width="80">
            <template #default="{ row }">
              {{ row.recipeSnapshot.version ? `v${row.recipeSnapshot.version}` : '-' }}
            </template>
          </el-table-column>
          <el-table-column prop="quantityG" label="总净重" width="100">
            <template #default="{ row }">
              {{ row.quantityG }}g
            </template>
          </el-table-column>
          <el-table-column prop="packageCount" label="包装数量" width="100">
            <template #default="{ row }">
              {{ row.packageCount }}袋
            </template>
          </el-table-column>
          <el-table-column prop="packageSpecG" label="分装规格" min-width="140">
            <template #default="{ row }">
              {{ formatItemPackagePlanText(row) }}
            </template>
          </el-table-column>
          <el-table-column prop="dailyIntakeG" label="日摄入" width="100">
            <template #default="{ row }">
              {{ row.dailyIntakeG }}g
            </template>
          </el-table-column>
          <el-table-column label="定制要求" width="150">
            <template #default="{ row }">
              {{ row.customRequirements || '-' }}
            </template>
          </el-table-column>
          <el-table-column label="操作" width="120">
            <template #default="{ row }">
              <el-button
                type="primary"
                size="small"
                link
                @click="handleViewSnapshot(row.recipeSnapshot)"
              >
                查看快照
              </el-button>
            </template>
          </el-table-column>
        </el-table>
      </el-card>

      <!-- 价格明细 -->
      <el-card v-if="effectivePricingBreakdown" class="info-card" shadow="never">
        <template #header>
          <span class="card-title">价格明细</span>
        </template>
        <el-descriptions :column="2" border>
          <el-descriptions-item label="原料成本">
            ¥{{ Number(effectivePricingBreakdown.costIngredients || 0).toFixed(2) }}
          </el-descriptions-item>
          <el-descriptions-item label="包装成本">
            ¥{{ Number(effectivePricingBreakdown.costPackaging || 0).toFixed(2) }}
          </el-descriptions-item>
          <el-descriptions-item label="人工成本">
            ¥{{ Number(effectivePricingBreakdown.costLabor || 0).toFixed(2) }}
          </el-descriptions-item>
          <el-descriptions-item label="分摊费用">
            ¥{{ Number(effectivePricingBreakdown.costOverhead || 0).toFixed(2) }}
          </el-descriptions-item>
          <el-descriptions-item label="总成本">
            ¥{{ Number(effectivePricingBreakdown.totalProductCost || 0).toFixed(2) }}
          </el-descriptions-item>
          <el-descriptions-item label="产品价格">
            ¥{{ Number(effectivePricingBreakdown.productPrice || 0).toFixed(2) }}
          </el-descriptions-item>
          <el-descriptions-item label="运费">
            ¥{{ Number(effectivePricingBreakdown.shippingFee || 0).toFixed(2) }}
          </el-descriptions-item>
          <el-descriptions-item
            v-if="Number(effectivePricingBreakdown.discountAmount || 0) > 0"
            label="周期阶梯优惠"
          >
            <span style="color: #e6a23c; font-weight: 600;">
              -¥{{ Number(effectivePricingBreakdown.discountAmount).toFixed(2) }}
            </span>
          </el-descriptions-item>
          <el-descriptions-item label="订单总价">
            <span v-if="order.isSelfUse" class="self-use-amount">
              内部自用 ¥0.00
            </span>
            <span v-else class="total-price">
              ¥{{ order.pricingBreakdownSnapshot.totalPrice.toFixed(2) }}
            </span>
          </el-descriptions-item>
        </el-descriptions>
      </el-card>

      <!-- 财务结算 -->
      <el-card class="info-card" shadow="never">
        <template #header>
          <div class="card-header-with-action">
            <span class="card-title">财务结算</span>
            <div class="financial-actions">
              <el-button v-if="!isSelfUseOrder" size="small" @click="openAdjustmentDialog">
                新增调整
              </el-button>
              <el-button
                size="small"
                :loading="financialLoading"
                @click="loadFinancialSummary"
              >
                刷新
              </el-button>
            </div>
          </div>
        </template>

        <el-skeleton v-if="financialLoading && !financialSummary" :rows="4" animated />
        <template v-else-if="financialSummary">
          <el-alert
            v-if="isSelfUseOrder"
            title="内部自用单（实付 ¥0.00，不计入商业营收与毛利）；以下保留本单预计成本与完工后的实际食材生产成本供核对。"
            type="info"
            :closable="false"
            class="financial-alert"
          />
          <el-alert
            v-if="financialSummary.settlementStatus === 'PENDING'"
            title="该订单尚未完成生产成本结算，实际成本和差价建议会在生产批次完成后生成。"
            type="info"
            :closable="false"
            class="financial-alert"
          />
          <el-alert
            v-else-if="!isSelfUseOrder && getPendingAdjustmentAmount(financialSummary.adjustmentSummary) !== 0"
            :title="getPendingAdjustmentText(financialSummary.adjustmentSummary)"
            :type="getPendingAdjustmentTagType(financialSummary.adjustmentSummary)"
            :closable="false"
            class="financial-alert"
          />
          <el-alert
            v-if="financialSummary.refundStatus"
            :title="financialSummary.refundStatus.statusText"
            :type="financialSummary.refundStatus.success ? 'success' : 'warning'"
            :closable="false"
            class="financial-alert"
          />

          <el-descriptions :column="2" border>
            <el-descriptions-item label="结算状态">
              <el-tag :type="financialSummary.settlementStatus === 'SETTLED' ? 'success' : 'info'">
                {{ financialSummary.settlementStatus === 'SETTLED' ? '已结算' : '待结算' }}
              </el-tag>
            </el-descriptions-item>
            <el-descriptions-item label="订单收入">
              <span v-if="isSelfUseOrder" class="self-use-amount">内部自用 ¥0.00</span>
              <span v-else>{{ formatFinancialAmount(financialSummary.revenue) }}</span>
            </el-descriptions-item>
            <el-descriptions-item label="预计成本">
              {{ formatFinancialAmount(financialSummary.estimatedCost) }}
            </el-descriptions-item>
            <el-descriptions-item v-if="!isSelfUseOrder" label="预计毛利">
              {{ formatFinancialAmount(financialSummary.estimatedMargin) }}
            </el-descriptions-item>
            <el-descriptions-item label="实际成本">
              {{ formatFinancialAmount(financialSummary.actualCost) }}
            </el-descriptions-item>
            <el-descriptions-item v-if="!isSelfUseOrder" label="实际毛利">
              {{ formatFinancialAmount(financialSummary.actualMargin) }}
            </el-descriptions-item>
            <el-descriptions-item v-if="financialSummary.refundStatus" label="退款状态" :span="2">
              <el-tag :type="financialSummary.refundStatus.success ? 'success' : 'warning'">
                {{ financialSummary.refundStatus.statusText }}
              </el-tag>
            </el-descriptions-item>
            <el-descriptions-item v-if="financialSummary.refundStatus" label="退款单号">
              {{ financialSummary.refundStatus.outRefundNo || '-' }}
            </el-descriptions-item>
            <el-descriptions-item v-if="financialSummary.refundStatus" label="退款金额">
              {{ formatFinancialAmount(financialSummary.refundStatus.amount) }}
            </el-descriptions-item>
            <template v-if="!isSelfUseOrder">
              <el-descriptions-item label="差价建议">
                <el-tag :type="getAdjustmentTagType(financialSummary.shortageAdjustmentAmount)">
                  {{ getAdjustmentText(financialSummary.shortageAdjustmentAmount) }}
                </el-tag>
              </el-descriptions-item>
              <el-descriptions-item label="需要补收">
                <el-tag :type="financialSummary.requiresCustomerPayment ? 'danger' : 'success'">
                  {{ financialSummary.requiresCustomerPayment ? '是' : '否' }}
                </el-tag>
              </el-descriptions-item>
              <el-descriptions-item label="待补差价">
                {{ formatFinancialAmount(financialSummary.adjustmentSummary?.pendingExtraPaymentAmount) }}
              </el-descriptions-item>
              <el-descriptions-item label="待退差价">
                {{ formatFinancialAmount(financialSummary.adjustmentSummary?.pendingRefundAmount) }}
              </el-descriptions-item>
              <el-descriptions-item label="净收入">
                {{ formatFinancialAmount(financialSummary.netRevenue) }}
              </el-descriptions-item>
            </template>
            <template v-if="financialSummary.latestSettlement">
              <el-descriptions-item label="生产批次">
                {{ financialSummary.latestSettlement.productionBatchId }}
              </el-descriptions-item>
              <el-descriptions-item label="结算时间">
                {{
                  financialSummary.latestSettlement.settledAt
                    ? formatTime(financialSummary.latestSettlement.settledAt)
                    : '-'
                }}
              </el-descriptions-item>
              <el-descriptions-item label="计划成品">
                {{ financialSummary.latestSettlement.plannedOutputG }}g
              </el-descriptions-item>
              <el-descriptions-item label="实际成品">
                {{ financialSummary.latestSettlement.actualOutputG }}g
              </el-descriptions-item>
              <el-descriptions-item label="成品缺口">
                {{ financialSummary.latestSettlement.shortageG }}g
              </el-descriptions-item>
            </template>
          </el-descriptions>
          <el-table
            v-if="financialSummary.adjustments?.length"
            :data="financialSummary.adjustments"
            class="adjustment-table"
            size="small"
            border
          >
            <el-table-column label="类型" width="110">
              <template #default="{ row }">
                {{ getAdjustmentTypeText(row.adjustmentType) }}
              </template>
            </el-table-column>
            <el-table-column label="金额" width="120">
              <template #default="{ row }">
                {{ formatFinancialAmount(row.amount) }}
              </template>
            </el-table-column>
            <el-table-column prop="reason" label="原因" min-width="180" />
            <el-table-column label="状态" width="100">
              <template #default="{ row }">
                <el-tag :type="getAdjustmentStatusType(row.status)">
                  {{ getAdjustmentStatusText(row.status) }}
                </el-tag>
              </template>
            </el-table-column>
            <el-table-column label="顾客可见" width="95">
              <template #default="{ row }">
                {{ row.visibleToCustomer ? '是' : '否' }}
              </template>
            </el-table-column>
            <el-table-column label="操作" width="150">
              <template #default="{ row }">
                <el-button
                  v-if="row.status === 'PENDING'"
                  link
                  type="success"
                  @click="updateAdjustmentStatus(row, 'SETTLED')"
                >
                  标记已处理
                </el-button>
                <el-button
                  v-if="row.status === 'PENDING'"
                  link
                  type="danger"
                  @click="updateAdjustmentStatus(row, 'CANCELLED')"
                >
                  取消
                </el-button>
              </template>
            </el-table-column>
          </el-table>
        </template>
        <el-empty v-else description="暂无财务结算数据" />
      </el-card>

      <!-- 操作记录 -->
      <el-card class="info-card" shadow="never">
        <template #header>
          <span class="card-title">操作记录</span>
        </template>
        <order-timeline v-if="orderHistory.length > 0" :history="orderHistory" />
        <el-empty v-else description="暂无操作记录" />
      </el-card>

      <!-- 操作按钮区域 -->
      <el-card class="action-card" shadow="never">
        <div class="action-buttons">
          <!-- PENDING_PAYMENT状态：管理员确认收款或取消订单 -->
          <template v-if="order.status === OrderStatusEnum.PENDING_PAYMENT">
            <el-button v-if="isAdmin" type="success" @click="handleConfirmPayment">确认收款</el-button>
            <el-button v-if="isAdmin" type="danger" @click="handleCancelOrder">取消订单</el-button>
            <el-alert
              title="等待用户完成线下支付后，点击确认收款按钮"
              type="info"
              :closable="false"
              style="margin-top: 10px"
            />
          </template>

          <!-- PAID状态：试吃装是现货，付款后可直接发货；普通鲜食等生产批次 -->
          <template v-if="order.status === OrderStatusEnum.PAID">
            <el-button
              v-if="canShipFromAdmin(order)"
              type="primary"
              :disabled="hasPendingRefund"
              @click="handleShip"
            >
              发货
            </el-button>
            <el-button
              v-if="isAdmin"
              type="danger"
              :loading="cancelPreviewLoading"
              :disabled="hasPendingRefund"
              @click="handleCancelOrder"
            >
              取消订单
            </el-button>
            <el-alert
              v-if="hasPendingRefund"
              title="微信退款处理中 · 到账后将自动取消，期间不可发货或重复取消"
              type="warning"
              :closable="false"
              style="margin-top: 10px"
            />
            <el-alert
              v-else
              :title="paidOrderHint(order)"
              type="info"
              :closable="false"
              style="margin-top: 10px"
            />
          </template>

          <!-- 内部生产状态（PURCHASING, IN_PRODUCTION）：普通鲜食已锁死；试吃装为公共 100g 库存，未发货前仍允许管理员取消 -->
          <template
            v-else-if="
              order.status === OrderStatusEnum.PURCHASING ||
              order.status === OrderStatusEnum.IN_PRODUCTION
            "
          >
            <el-button
              v-if="isAdmin && order.type === OrderTypeEnum.TASTING_PACK"
              type="danger"
              :loading="cancelPreviewLoading"
              :disabled="hasPendingRefund"
              @click="handleCancelOrder"
            >
              取消订单
            </el-button>
            <el-alert
              :title="
                order.type === OrderTypeEnum.TASTING_PACK
                  ? '该试吃装处于未发货补库排产阶段，取消后将联动全额退款并释放占用库存（已启动的公共补库单照常入库）。'
                  : '订单已进入采购/生产环节，不可直接取消；如需处理请走协商部分退款（最多退至实付以下）或售后流程。'
              "
              type="warning"
              :closable="false"
              style="margin-top: 10px"
            />
          </template>

          <!-- FREEZING状态：可以发货（退款处理中锁定）；普通鲜食已锁死，未发货试吃装仍允许管理员取消 -->
          <template v-else-if="order.status === OrderStatusEnum.FREEZING">
            <el-button
              type="primary"
              :disabled="hasPendingRefund"
              @click="handleShip"
            >
              发货
            </el-button>
            <el-button
              v-if="isAdmin && order.type === OrderTypeEnum.TASTING_PACK"
              type="danger"
              :loading="cancelPreviewLoading"
              :disabled="hasPendingRefund"
              @click="handleCancelOrder"
            >
              取消订单
            </el-button>
            <el-alert
              v-if="hasPendingRefund"
              title="微信退款处理中 · 期间不可发货"
              type="warning"
              :closable="false"
              style="margin-top: 10px"
            />
            <el-alert
              :title="
                order.type === OrderTypeEnum.TASTING_PACK
                  ? '试吃装尚未发货，管理员可取消并联动全额退款、释放占袋库存。'
                  : '订单已急冻待发，不可直接取消；如需处理请走协商部分退款（最多退至实付以下）或售后流程。'
              "
              type="info"
              :closable="false"
              style="margin-top: 10px"
            />
          </template>

          <!-- SHIPPED状态：确认收货（试吃装额外支持免费补发） -->
          <template v-else-if="order.status === OrderStatusEnum.SHIPPED">
            <el-button type="success" @click="handleComplete">确认收货</el-button>
            <el-button
              v-if="isAdmin && order.type === OrderTypeEnum.TASTING_PACK"
              type="warning"
              :loading="reshipping"
              @click="handleReshipTastingPack"
            >
              免费补发
            </el-button>
          </template>

          <!-- COMPLETED状态（试吃装额外支持免费补发） -->
          <template v-else-if="order.status === OrderStatusEnum.COMPLETED">
            <el-button disabled>订单已完成</el-button>
            <el-button
              v-if="isAdmin && order.type === OrderTypeEnum.TASTING_PACK"
              type="warning"
              :loading="reshipping"
              @click="handleReshipTastingPack"
            >
              免费补发
            </el-button>
          </template>

          <!-- CANCELLED状态 -->
          <template v-else-if="order.status === OrderStatusEnum.CANCELLED">
            <el-button disabled>订单已取消</el-button>
          </template>

          <!-- AFTERSALE状态：支持多食谱局部重做、试吃装免费补发与按菜品部分退款 -->
          <template v-else-if="order.status === OrderStatusEnum.AFTERSALE">
            <el-button
              v-if="
                canShowTastingAftersaleReship({
                  isAdmin,
                  orderType: order.type,
                  orderStatus: order.status,
                  aftersaleType: order.aftersaleType,
                  shippedAt: order.shippedAt,
                })
              "
              type="warning"
              @click="openAftersaleDialog('reshipped')"
            >
              免费补发（生成 0 元补发单）
            </el-button>
            <el-button
              v-if="order.type !== OrderTypeEnum.TASTING_PACK && order.aftersaleType === 'REMAKE'"
              type="primary"
              :disabled="allItemsUnavailableForRemake"
              @click="openAftersaleDialog('remade')"
            >
              {{ allItemsUnavailableForRemake ? '全部食谱已重做/退款' : '安排重做（支持仅重做所选食谱）' }}
            </el-button>
            <el-button
              v-if="isAdmin && (order.aftersaleType === 'REFUND' || (order.paymentMethod === 'WECHAT_PAY' && aftersaleRemainingRefundable > 0))"
              type="danger"
              :disabled="aftersaleRemainingRefundable <= 0"
              @click="openAftersaleDialog('refunded')"
            >
              审核退款（支持按食谱部分退款）
            </el-button>
            <el-button @click="openAftersaleDialog('resolved')">
              驳回 / 售后结案
            </el-button>
            <el-alert
              :title="aftersaleSummaryBanner"
              type="warning"
              :closable="false"
              style="margin-top: 10px"
            />
          </template>
        </div>
      </el-card>
    </div>

    <!-- 局部售后处理对话框 -->
    <el-dialog
      v-model="aftersaleDialogVisible"
      :title="aftersaleDialogTitle"
      width="620px"
      :close-on-click-modal="false"
    >
      <el-form v-if="order" label-width="110px">
        <el-form-item label="顾客售后理由">
          <div>{{ order.aftersaleReason || '-' }}</div>
        </el-form-item>

        <el-form-item
          v-if="aftersaleForm.resolutionType !== 'resolved' && aftersaleForm.resolutionType !== 'reshipped' && order.items.length > 1"
          label="选择涉及食谱"
        >
          <el-checkbox-group
            v-model="aftersaleForm.orderItemIds"
            style="display: flex; flex-direction: column; gap: 8px; width: 100%;"
            @change="onAftersaleItemsChange"
          >
            <el-checkbox
              v-for="item in order.items"
              :key="item.id"
              :label="item.id"
              :disabled="isItemAlreadyRemade(item.id) || isItemAlreadyRefunded(item.id)"
            >
              <span>
                {{ item.recipeSnapshot?.name }}（{{ item.quantityG }}g / {{ item.packageCount }}袋）
                <strong v-if="item.itemDisplayTotal !== undefined">
                  · 实付 ¥{{ Number(item.itemDisplayTotal).toFixed(2) }}
                </strong>
                <el-tag
                  v-if="isAftersaleSelectedItem(item.id)"
                  size="small"
                  type="danger"
                  style="margin-left: 6px"
                >
                  顾客勾选
                </el-tag>
                <el-tag
                  v-if="isItemAlreadyRemade(item.id)"
                  size="small"
                  type="info"
                  style="margin-left: 6px"
                >
                  已重做
                </el-tag>
                <el-tag
                  v-if="isItemAlreadyRefunded(item.id)"
                  size="small"
                  type="warning"
                  style="margin-left: 6px"
                >
                  已退款
                </el-tag>
              </span>
            </el-checkbox>
          </el-checkbox-group>
        </el-form-item>

        <el-form-item
          v-if="aftersaleForm.resolutionType === 'remade'"
          label="重做制作日期"
        >
          <el-date-picker
            v-model="aftersaleForm.targetProductionDate"
            type="date"
            value-format="YYYY-MM-DD"
            placeholder="请选择重做单制作日期"
          />
        </el-form-item>

        <template v-if="aftersaleForm.resolutionType === 'refunded'">
          <el-form-item label="已退 / 剩余可退">
            <span>
              已退 ¥{{ Number(order.refundSummary?.totalRefunded || 0).toFixed(2) }}
              / 剩余可退 <strong>¥{{ aftersaleRemainingRefundable.toFixed(2) }}</strong>
            </span>
          </el-form-item>
          <el-form-item label="本次退款金额">
            <el-input-number
              v-model="aftersaleForm.refundAmount"
              :min="0.01"
              :max="aftersaleRemainingRefundable"
              :precision="2"
              :step="1"
              controls-position="right"
            />
          </el-form-item>
        </template>

        <el-form-item label="处理备注">
          <el-input
            v-model="aftersaleForm.adminNote"
            type="textarea"
            :rows="3"
            maxlength="300"
            show-word-limit
            placeholder="请输入处理说明"
          />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="aftersaleDialogVisible = false">取消</el-button>
        <el-button
          type="primary"
          :loading="submittingAftersale"
          @click="submitAftersaleResolve"
        >
          确认提交
        </el-button>
      </template>
    </el-dialog>

    <!-- 对话框组件 -->
    <cancel-dialog
      v-model="cancelDialogVisible"
      :order-id="order?.id"
      :preview="cancelPreview"
      :order-meta="cancelOrderMeta"
      :submitting="cancelSubmitting"
      @submit="handleCancelSubmit"
    />

    <shipping-dialog
      v-model="shippingDialogVisible"
      :order-id="order?.id"
      @submit="handleShippingSubmit"
    />

    <!-- 确认收款对话框 -->
    <confirm-payment-dialog
      v-model="confirmPaymentDialogVisible"
      :order="order"
      @submit="handleConfirmPaymentSubmit"
    />

    <recipe-snapshot-dialog
      v-model="snapshotDialogVisible"
      :snapshot="currentSnapshot"
    />

    <el-dialog
      v-model="adjustmentDialogVisible"
      title="新增结算调整"
      width="520px"
    >
      <el-form label-width="110px">
        <el-form-item label="调整金额">
          <el-input-number
            v-model="adjustmentForm.amount"
            :precision="2"
            :step="1"
            :max="
              isLockedOrderStage && adjustmentForm.adjustmentType === 'REFUND'
                ? lockedStageMaxRefundAmount
                : undefined
            "
            controls-position="right"
          />
        </el-form-item>
        <el-alert
          v-if="isLockedOrderStage && adjustmentForm.adjustmentType === 'REFUND'"
          :title="`采购/生产/急冻阶段不可全额退完，部分退款金额必须严格小于剩余可退实付金额（最多 ¥${lockedStageMaxRefundAmount.toFixed(2)}）`"
          type="warning"
          :closable="false"
          style="margin-bottom: 14px"
        />
        <el-form-item label="调整类型">
          <el-select v-model="adjustmentForm.adjustmentType">
            <el-option label="补收差价" value="EXTRA_PAYMENT" />
            <el-option label="退款/退差价" value="REFUND" />
            <el-option label="人工优惠" value="DISCOUNT" />
            <el-option label="人工修正" value="MANUAL_CORRECTION" />
          </el-select>
        </el-form-item>
        <el-form-item label="原因">
          <el-input
            v-model="adjustmentForm.reason"
            maxlength="200"
            show-word-limit
            placeholder="例如补收定制分装差价、退生产缺口差价"
          />
        </el-form-item>
        <el-form-item label="顾客可见">
          <el-switch v-model="adjustmentForm.visibleToCustomer" />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="adjustmentDialogVisible = false">取消</el-button>
        <el-button
          type="primary"
          :loading="savingAdjustment"
          @click="submitAdjustment"
        >
          保存
        </el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { orderTypeLabel, orderTypeTagType } from './orderType';

import { ref, computed, onMounted, reactive, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { canShowTastingAftersaleReship } from './tastingPackOrderActions'
import { ElMessage, ElMessageBox } from 'element-plus'
import OrderTimeline from './components/OrderTimeline.vue'
import CancelDialog, { type CancelDialogOrderMeta } from './components/CancelDialog.vue'
import ShippingDialog from './components/ShippingDialog.vue'
import ConfirmPaymentDialog from './components/ConfirmPaymentDialog.vue'
import RecipeSnapshotDialog from './components/RecipeSnapshotDialog.vue'
import {
  orderApi,
  type AdminCancelPreview,
  type AdminCancelRequest,
} from '@/api/orders'
import {
  OrderStatus,
  OrderType,
  PaymentStatus
} from '@/types/order'
import { formatDateTime, formatDate } from '@/utils/date'
import type {
  Order,
  CancelledBy,
  OrderHistory,
  OrderFinancialSummary,
  OrderSettlementAdjustment,
  RecipeSnapshot
} from '@/types/order'
import {
  canShipFromAdmin,
  paidOrderHint
} from './orderShippingActions'
import {
  formatFinancialAmount,
  getAdjustmentTagType,
  getAdjustmentText,
  getPendingAdjustmentAmount,
  getPendingAdjustmentTagType,
  getPendingAdjustmentText
} from './orderFinancialSummary'
import { useIsAdmin } from '@/composables/useAdminRole'

const isAdmin = useIsAdmin()

// 使枚举在模板中可用
const OrderStatusEnum = OrderStatus
const OrderTypeEnum = OrderType
const PaymentStatusEnum = PaymentStatus

const props = withDefaults(
  defineProps<{
    orderId?: string
    drawerMode?: boolean
  }>(),
  {
    orderId: '',
    drawerMode: false,
  }
)

const emit = defineEmits<{
  (e: 'refresh'): void
  (e: 'close'): void
  (e: 'open-full', orderId: string): void
}>()

const route = useRoute()
const router = useRouter()

const orderId = computed(() => props.orderId || (route.params.id as string))

const loading = ref(false)
const order = ref<Order | null>(null)
const orderHistory = ref<OrderHistory[]>([])
const financialSummary = ref<OrderFinancialSummary | null>(null)
const financialLoading = ref(false)
const remarkDraft = ref('')
const savingRemark = ref(false)
const savingSousVide = ref(false)
const wechatShippingUploading = ref(false)
const adjustmentDialogVisible = ref(false)
const savingAdjustment = ref(false)
const adjustmentForm = reactive({
  amount: 0,
  adjustmentType: 'EXTRA_PAYMENT' as
    | 'REFUND'
    | 'EXTRA_PAYMENT'
    | 'DISCOUNT'
    | 'MANUAL_CORRECTION',
  reason: '',
  visibleToCustomer: true
})

// 对话框
const cancelDialogVisible = ref(false)
const cancelPreviewLoading = ref(false)
const cancelSubmitting = ref(false)
const cancelPreview = ref<AdminCancelPreview | null>(null)
const shippingDialogVisible = ref(false)
const confirmPaymentDialogVisible = ref(false)
const snapshotDialogVisible = ref(false)
const currentSnapshot = ref<RecipeSnapshot | undefined>(undefined)

const isSelfUseOrder = computed(() =>
  Boolean(financialSummary.value?.isSelfUse || order.value?.isSelfUse),
)

const isLockedOrderStage = computed(() => {
  const status = order.value?.status
  return (
    status === OrderStatusEnum.PURCHASING ||
    status === OrderStatusEnum.IN_PRODUCTION ||
    status === OrderStatusEnum.FREEZING
  )
})

const hasPendingRefund = computed(() => {
  const status = String(
    financialSummary.value?.refundStatus?.status ||
      order.value?.refundStatus?.status ||
      '',
  ).toUpperCase()
  return status === 'PENDING' || status === 'PROCESSING'
})

const remainingRefundableAmount = computed(() => {
  const paid = Number(order.value?.amountTotal ?? financialSummary.value?.revenue ?? 0)
  const settledRefund = Number(
    financialSummary.value?.adjustmentSummary?.settledRefundAmount ?? 0,
  )
  const wechatRefunded =
    financialSummary.value?.refundStatus?.success
      ? Number(financialSummary.value.refundStatus.amount ?? 0)
      : 0
  const refunded = Math.max(settledRefund, wechatRefunded)
  return Math.max(0, Number((paid - refunded).toFixed(2)))
})

const lockedStageMaxRefundAmount = computed(() => {
  const remain = remainingRefundableAmount.value
  if (remain <= 0.01) return 0
  return Number((remain - 0.01).toFixed(2))
})

const cancelOrderMeta = computed<CancelDialogOrderMeta | null>(() => {
  if (!order.value) return null
  return {
    orderNo: order.value.id,
    typeLabel: orderTypeLabel(order.value.type),
    customerName: getCustomerName(),
    dogName: getDogSummary(),
    statusLabel: getStatusText(order.value),
  }
})
const normalizedRemarkDraft = computed(() => remarkDraft.value.trim())
const isRemarkDirty = computed(() => {
  const currentRemark = (order.value?.adminRemark ?? '').trim()
  return normalizedRemarkDraft.value !== currentRemark
})

/**
 * 顾客在确认订单页填的备注（存在每条订单明细的 customRequirements 上）。
 * 一个订单可能有多条明细，同一条备注会重复，所以去重后再合并展示。
 */
const customerNoteText = computed(() => {
  const notes = (order.value?.items ?? [])
    .map((item) => (item.customRequirements ?? '').trim())
    .filter((note, index, all) => Boolean(note) && all.indexOf(note) === index)

  return notes.join('；')
})

// 快递公司配置
const carriers: Record<string, string> = {
  SF: '顺丰速运',
  YTO: '圆通速递',
  STO: '申通快递',
  ZTO: '中通快递',
  YD: '韵达速递',
  EMS: 'EMS',
  JD: '京东快递',
  POSTB: '邮政包裹'
}

// 加载订单详情
const loadOrder = async () => {
  loading.value = true
  try {
    const data = await orderApi.getDetail(orderId.value)
    order.value = data
    remarkDraft.value = data.adminRemark || ''
  } catch (error) {
    ElMessage.error('加载订单详情失败')
  } finally {
    loading.value = false
  }
}

// 加载订单历史
const loadHistory = async () => {
  try {
    const data = await orderApi.getHistory(orderId.value)
    orderHistory.value = data
  } catch (error) {
    console.error('加载订单历史失败:', error)
  }
}

const loadFinancialSummary = async () => {
  financialLoading.value = true
  try {
    financialSummary.value = await orderApi.getFinancialSummary(orderId.value)
  } catch (error) {
    console.error('加载订单财务结算失败:', error)
    financialSummary.value = null
    ElMessage.error('加载订单财务结算失败')
  } finally {
    financialLoading.value = false
  }
}

const openAdjustmentDialog = () => {
  adjustmentForm.amount = 0
  adjustmentForm.adjustmentType = 'EXTRA_PAYMENT'
  adjustmentForm.reason = ''
  adjustmentForm.visibleToCustomer = true
  adjustmentDialogVisible.value = true
}

const submitAdjustment = async () => {
  if (!adjustmentForm.amount) {
    ElMessage.warning('调整金额不能为0')
    return
  }
  if (
    isLockedOrderStage.value &&
    adjustmentForm.adjustmentType === 'REFUND' &&
    Math.abs(adjustmentForm.amount) >= remainingRefundableAmount.value
  ) {
    ElMessage.warning(
      `采购/生产/急冻阶段不可全额退完，部分退款金额必须严格小于剩余可退金额（最多可退 ¥${lockedStageMaxRefundAmount.value.toFixed(2)}）`,
    )
    return
  }
  if (!adjustmentForm.reason.trim()) {
    ElMessage.warning('请填写调整原因')
    return
  }

  savingAdjustment.value = true
  try {
    await orderApi.createSettlementAdjustment(orderId.value, {
      amount: adjustmentForm.amount,
      adjustmentType: adjustmentForm.adjustmentType,
      reason: adjustmentForm.reason.trim(),
      visibleToCustomer: adjustmentForm.visibleToCustomer
    })
    ElMessage.success('结算调整已创建')
    adjustmentDialogVisible.value = false
    await loadFinancialSummary()
  } catch (error: any) {
    ElMessage.error(error.message || '创建结算调整失败')
  } finally {
    savingAdjustment.value = false
  }
}

const updateAdjustmentStatus = async (
  adjustment: OrderSettlementAdjustment,
  status: 'SETTLED' | 'CANCELLED'
) => {
  try {
    await orderApi.updateSettlementAdjustmentStatus(orderId.value, adjustment.id, {
      status
    })
    ElMessage.success(status === 'SETTLED' ? '已标记处理完成' : '已取消调整')
    await loadFinancialSummary()
  } catch (error: any) {
    ElMessage.error(error.message || '更新结算调整失败')
  }
}

const getAdjustmentTypeText = (type: string) => {
  const textMap: Record<string, string> = {
    REFUND: '退款/退差价',
    EXTRA_PAYMENT: '补收差价',
    DISCOUNT: '人工优惠',
    MANUAL_CORRECTION: '人工修正'
  }
  return textMap[type] || type
}

const getAdjustmentStatusText = (status: string) => {
  const textMap: Record<string, string> = {
    PENDING: '待处理',
    SETTLED: '已处理',
    CANCELLED: '已取消'
  }
  return textMap[status] || status
}

const getAdjustmentStatusType = (status: string) => {
  if (status === 'SETTLED') return 'success'
  if (status === 'CANCELLED') return 'info'
  return 'warning'
}

// 获取进度条激活步骤
const getStepActive = () => {
  if (!order.value) return 0

  const status = order.value.status

  if (status === OrderStatusEnum.COMPLETED) return 4
  if (status === OrderStatusEnum.SHIPPED) return 3
  if (status === OrderStatusEnum.FREEZING) return 2
  if (
    [
      OrderStatusEnum.IN_PRODUCTION,
      OrderStatusEnum.PURCHASING
    ].includes(status)
  ) {
    return 1
  }
  if (status === OrderStatusEnum.PAID) return 0
  // INIT 和 PENDING_PAYMENT 状态对管理员来说几乎看不到，也显示为已完成第一步
  if (status === OrderStatusEnum.PENDING_PAYMENT || status === OrderStatusEnum.INIT) return 0

  return 0
}

// 获取生产阶段的详细描述
const getProductionDescription = () => {
  if (!order.value) return ''

  const status = order.value.status

  if (status === OrderStatusEnum.PURCHASING) return '采购中'
  if (status === OrderStatusEnum.IN_PRODUCTION) return '生产中'
  if (status === OrderStatusEnum.FREEZING) return '急冻中'

  return ''
}

// 返回
const goBack = () => {
  router.back()
}

// 格式化时间
const formatTime = (time: string | Date) => formatDateTime(time)

// 获取状态类型
const getStatusType = (orderOrStatus: Order | OrderStatus) => {
  const status = typeof orderOrStatus === 'string' ? orderOrStatus : orderOrStatus.status
  if (typeof orderOrStatus !== 'string' && isRefundedOrder(orderOrStatus)) return 'success'
  const typeMap: Record<string, any> = {
    INIT: 'info',
    PENDING_PAYMENT: 'warning',
    PAID: 'success',
    PURCHASING: 'primary',
    IN_PRODUCTION: 'primary',
    FREEZING: 'primary',
    SHIPPED: 'info',
    COMPLETED: 'success',
    CANCELLED: 'danger',
    AFTERSALE: 'warning'
  }
  return typeMap[status] || ''
}

// 获取状态文本
const getStatusText = (orderOrStatus: Order | OrderStatus) => {
  const status = typeof orderOrStatus === 'string' ? orderOrStatus : orderOrStatus.status
  if (typeof orderOrStatus !== 'string' && isRefundedOrder(orderOrStatus)) {
    return '已退款（钱款原路退回）'
  }
  const textMap: Record<string, string> = {
    INIT: '订单创建',
    PENDING_PAYMENT: '待付款',
    PAID: '已付款',
    PURCHASING: '采购中',
    IN_PRODUCTION: '生产中',
    FREEZING: '急冻中待发货',
    SHIPPED: '已发货',
    COMPLETED: '已完成',
    CANCELLED: '已取消',
    AFTERSALE: '售后中'
  }
  return textMap[status] || status
}

const isRefundedOrder = (currentOrder: Order) => {
  return currentOrder.status === OrderStatusEnum.CANCELLED && currentOrder.refundStatus?.success === true
}

// 获取支付状态文本
const getPaymentStatusText = (status?: PaymentStatus) => {
  if (!status) return '-'
  const map = {
    [PaymentStatus.PENDING]: '待支付',
    [PaymentStatus.SUCCESS]: '支付成功',
    [PaymentStatus.FAILED]: '支付失败'
  }
  return map[status] || status
}

const getPaymentMethodText = (method?: string | null) => {
  if (!method) return '-'
  const map: Record<string, string> = {
    WECHAT_PAY: '微信支付',
    WECHAT: '微信支付',
    OFFLINE: '线下支付',
    CASH: '现金',
    BANK_TRANSFER: '银行转账',
    SELF_USE: '内部自用'
  }
  return map[method] || method
}

const getCustomerName = () => {
  return order.value?.address?.recipientName || order.value?.customer?.nickname || '未记录'
}

const getCustomerPhone = () => {
  return order.value?.address?.phone || order.value?.customer?.phone || '未记录'
}

const getAddressText = () => {
  const address = order.value?.address
  if (!address) {
    return order.value?.isSelfUse ? '内部自用免邮寄（无需地址）' : '未记录'
  }

  const region = address.regionText || [
    address.region?.province,
    address.region?.city,
    address.region?.district
  ].filter(Boolean).join(' ')

  return [region, address.detailAddress].filter(Boolean).join(' ') || '未记录'
}

const getDogSummary = () => {
  const dogNames = (order.value?.items || [])
    .map((item) => item.dog?.name)
    .filter(Boolean)

  if (dogNames.length > 0) {
    return Array.from(new Set(dogNames)).join('、')
  }

  return '未记录'
}

// 获取取消操作者文本
const getCancelledByText = (by?: CancelledBy) => {
  if (!by) return '-'
  const map = {
    customer: '客户',
    admin: '管理员',
    system: '系统'
  }
  return map[by] || by
}

// 获取快递公司名称
const getCarrierName = (code?: string) => {
  if (!code) return '-'
  return carriers[code] || code
}

// 是否可以编辑物流信息
const canEditShipping = computed(() => {
  return order.value?.status === OrderStatusEnum.SHIPPED
})

const canUploadWechatShipping = computed(() => {
  return Boolean(
    order.value &&
      order.value.status === OrderStatusEnum.SHIPPED &&
      order.value.trackingNumber &&
      order.value.carrierCode &&
      order.value.paymentMethod === 'WECHAT_PAY'
  )
})

// 发货
const handleShip = () => {
  shippingDialogVisible.value = true
}

// 发货提交
const handleShippingSubmit = async (data: {
  carrierCode: string
  trackingNumber: string
  boxIngredientId?: string | null
}) => {
  try {
    const shipRes = await orderApi.ship(orderId.value, {
      ...data,
      skipWaybillCheck: true,
    })
    if (shipRes && (shipRes as any).packagingWarning) {
      ElMessage.warning((shipRes as any).packagingWarning)
    }
    try {
      const result = await orderApi.uploadWechatShippingInfo(orderId.value)
      if (result.success) {
        ElMessage.success('发货成功，微信发货信息已上传')
      } else {
        ElMessage.warning(`发货成功，但微信发货信息未上传：${result.message}`)
      }
    } catch (uploadError: any) {
      ElMessage.warning(uploadError?.message || '发货成功，但微信发货信息上传失败')
    }
    loadOrder()
    loadHistory()
    emit('refresh')
  } catch (error) {
    ElMessage.error('发货失败')
  }
}

// 编辑物流信息
const handleEditShipping = () => {
  shippingDialogVisible.value = true
}

const handleUploadWechatShipping = async () => {
  if (!order.value) return

  try {
    await ElMessageBox.confirm(
      '系统发货时会自动上传微信发货信息。只有当微信后台提示未收到、自动上传失败，或历史订单需要修复时，才需要在这里重试上传。确认现在重试吗？',
      '微信发货异常重试',
      {
        type: 'warning',
        confirmButtonText: '确认重试',
        cancelButtonText: '取消'
      }
    )
  } catch (error) {
    return
  }

  wechatShippingUploading.value = true
  try {
    const result = await orderApi.uploadWechatShippingInfo(order.value.id)
    if (result.success) {
      ElMessage.success(result.message || '微信发货信息已上传')
    } else {
      ElMessage.warning(result.message || '微信发货信息上传未成功，请检查订单和支付配置')
    }
    loadHistory()
  } catch (error: any) {
    ElMessage.error(error?.message || '上传失败')
  } finally {
    wechatShippingUploading.value = false
  }
}

// 完成订单
const handleComplete = async () => {
  try {
    await ElMessageBox.confirm('确认订单已完成？', '确认操作', {
      type: 'warning'
    })
    await orderApi.complete(orderId.value)
    ElMessage.success('操作成功')
    loadOrder()
    loadHistory()
    emit('refresh')
  } catch (error: any) {
    if (error !== 'cancel') {
      ElMessage.error('操作失败')
    }
  }
}

// 取消订单（先拉取四场景预检，再弹出方案 A 确认弹窗）
const handleCancelOrder = async () => {
  if (!order.value || cancelPreviewLoading.value) return
  cancelPreviewLoading.value = true
  try {
    const preview = await orderApi.getCancelPreview(order.value.id)
    if (!preview.cancellable) {
      ElMessage.warning(
        preview.blockReason || preview.lockReason || '当前订单状态不可取消',
      )
      return
    }
    cancelPreview.value = preview
    cancelDialogVisible.value = true
  } catch (error: any) {
    ElMessage.error(error?.message || '获取取消预检失败')
  } finally {
    cancelPreviewLoading.value = false
  }
}

// 取消订单提交
const handleCancelSubmit = async (payload: AdminCancelRequest) => {
  if (cancelSubmitting.value) return
  cancelSubmitting.value = true
  try {
    const result = await orderApi.cancel(orderId.value, payload)
    cancelDialogVisible.value = false
    if (result?.outcome === 'REFUND_PROCESSING') {
      ElMessage.warning(
        result.message || '退款已发起，微信处理中；到账后订单将自动取消',
      )
    } else {
      ElMessage.success(result?.message || '订单已取消')
    }
    await Promise.all([loadOrder(), loadHistory(), loadFinancialSummary()])
    emit('refresh')
  } catch (error: any) {
    ElMessage.error(error?.message || '取消订单失败')
  } finally {
    cancelSubmitting.value = false
  }
}

// 确认收款
const handleConfirmPayment = () => {
  confirmPaymentDialogVisible.value = true
}

// 确认收款提交
const handleConfirmPaymentSubmit = async (data: { actualAmount?: number }) => {
  try {
    await orderApi.confirmOfflinePayment(orderId.value, data)
    ElMessage.success('确认收款成功')
    confirmPaymentDialogVisible.value = false
    loadOrder()
    loadHistory()
    emit('refresh')
  } catch (error: any) {
    ElMessage.error(error.message || '确认收款失败')
  }
}

const handleToggleSousVide = async (val: string | number | boolean) => {
  const nextVal = Boolean(val)
  savingSousVide.value = true
  try {
    const updatedOrder = await orderApi.updateSousVide(orderId.value, {
      requiresSousVide: nextVal,
    })
    order.value = updatedOrder
    ElMessage.success(nextVal ? '已标记为低温慢煮订单' : '已取消低温慢煮标记')
    emit('refresh')
  } catch (error: any) {
    ElMessage.error(error.message || '更新低温慢煮标记失败')
  } finally {
    savingSousVide.value = false
  }
}

const handleSaveRemark = async () => {
  if (!isRemarkDirty.value) return

  savingRemark.value = true
  try {
    const updatedOrder = await orderApi.updateRemark(orderId.value, {
      adminRemark: normalizedRemarkDraft.value || null
    })
    order.value = updatedOrder
    remarkDraft.value = updatedOrder.adminRemark || ''
    ElMessage.success('备注已保存')
  } catch (error: any) {
    ElMessage.error(error.message || '保存备注失败')
  } finally {
    savingRemark.value = false
  }
}

const handleClearRemark = async () => {
  if (!remarkDraft.value.trim()) return

  try {
    await ElMessageBox.confirm('确认清空管理员备注？', '提示', {
      type: 'warning'
    })
    remarkDraft.value = ''
    await handleSaveRemark()
  } catch (error: any) {
    if (error !== 'cancel') {
      ElMessage.error(error.message || '清空备注失败')
    }
  }
}

// 查看食谱快照
const handleViewSnapshot = (snapshot: RecipeSnapshot) => {
  currentSnapshot.value = snapshot
  snapshotDialogVisible.value = true
}

// 局部售后处理
const aftersaleDialogVisible = ref(false)
const submittingAftersale = ref(false)
const reshipping = ref(false)
const aftersaleForm = reactive<{
  resolutionType: 'remade' | 'reshipped' | 'refunded' | 'resolved'
  orderItemIds: string[]
  targetProductionDate: string
  refundAmount: number
  adminNote: string
}>({
  resolutionType: 'remade',
  orderItemIds: [],
  targetProductionDate: '',
  refundAmount: 0,
  adminNote: ''
})

const effectivePricingBreakdown = computed(() => {
  return order.value?.pricingBreakdownSnapshot ?? order.value?.pricingBreakdown ?? null
})

const formatLocalDateKey = (d: Date) => {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

const formatItemPackagePlanText = (row: any) => {
  if (Array.isArray(row?.packagePlan) && row.packagePlan.length > 1) {
    return row.packagePlan
      .map((p: any) => `${p.packageSpecG}g×${p.packageCount}袋`)
      .join(' + ')
  }
  return `${row?.packageSpecG ?? 0}g`
}

const isAftersaleSelectedItem = (itemId: string) => {
  return Boolean(order.value?.aftersaleOrderItemIds?.includes(itemId))
}

const isItemAlreadyRemade = (itemId: string) => {
  const remakes = order.value?.remakeOrders || []
  return remakes.some((r) => {
    if (!Array.isArray(r.remakeSourceOrderItemIds) || r.remakeSourceOrderItemIds.length === 0) {
      return true
    }
    return r.remakeSourceOrderItemIds.includes(itemId)
  })
}

const isItemAlreadyRefunded = (itemId: string) => {
  return Boolean(order.value?.refundedOrderItemIds?.includes(itemId))
}

const allItemsUnavailableForRemake = computed(() => {
  const items = order.value?.items || []
  if (items.length === 0) return true
  return items.every((it) => isItemAlreadyRemade(it.id) || isItemAlreadyRefunded(it.id))
})

const formatRemakeDishesLabel = (sourceIds?: string[]) => {
  const items = order.value?.items || []
  if (!Array.isArray(sourceIds) || sourceIds.length === 0) {
    return '整单重做'
  }
  const idSet = new Set(sourceIds)
  const names = items
    .filter((it) => idSet.has(it.id))
    .map((it) => it.recipeSnapshot?.name)
    .filter(Boolean)
  return names.length > 0 ? `重做食谱：${names.join('、')}` : `局部重做（${sourceIds.length} 道）`
}

const aftersaleRemainingRefundable = computed(() => {
  if (!order.value) return 0
  if (order.value.refundSummary) {
    return Math.max(0, Number(order.value.refundSummary.remainingRefundable || 0))
  }
  return Math.max(0, Number(order.value.amountTotal || 0))
})

const aftersaleDialogTitle = computed(() => {
  if (aftersaleForm.resolutionType === 'reshipped') return '免费补发试吃装（生成 0 元补发单）'
  if (aftersaleForm.resolutionType === 'remade') return '安排免费重做（支持局部重做）'
  if (aftersaleForm.resolutionType === 'refunded') return '审核通过并微信原路退款'
  return '驳回申请 / 售后结案'
})

const aftersaleSummaryBanner = computed(() => {
  if (!order.value) return '订单售后中'
  const selectedIds = order.value.aftersaleOrderItemIds || []
  const scopeText =
    selectedIds.length > 0 && selectedIds.length < order.value.items.length
      ? `顾客勾选了 ${selectedIds.length}/${order.value.items.length} 道问题食谱`
      : '整单售后申请'
  return `${scopeText} · 理由：${order.value.aftersaleReason || '-'}`
})

const calcSelectedItemsRefundAmount = (itemIds: string[]) => {
  if (!order.value) return 0
  const selectedSet = new Set(itemIds)
  const sum = order.value.items
    .filter((it) => selectedSet.has(it.id))
    .reduce((acc, it) => acc + Number(it.itemDisplayTotal ?? 0), 0)
  return Math.min(
    aftersaleRemainingRefundable.value,
    Math.round(sum * 100) / 100
  )
}

const onAftersaleItemsChange = () => {
  if (aftersaleForm.resolutionType === 'refunded' && order.value) {
    if (order.value.items.length > 1 && aftersaleForm.orderItemIds.length === 0) {
      aftersaleForm.refundAmount = 0
      return
    }
    aftersaleForm.refundAmount =
      aftersaleForm.orderItemIds.length > 0
        ? calcSelectedItemsRefundAmount(aftersaleForm.orderItemIds)
        : aftersaleRemainingRefundable.value
  }
}

const openAftersaleDialog = (resolutionType: 'remade' | 'reshipped' | 'refunded' | 'resolved') => {
  if (!order.value) return
  if (resolutionType === 'remade' && allItemsUnavailableForRemake.value) {
    ElMessage.warning('当前订单所有食谱均已重做或退款，请勿重复安排')
    return
  }
  aftersaleForm.resolutionType = resolutionType
  aftersaleForm.adminNote = ''
  const defaultIds =
    order.value.aftersaleOrderItemIds && order.value.aftersaleOrderItemIds.length > 0
      ? [...order.value.aftersaleOrderItemIds]
      : order.value.items.map((it) => it.id)
  aftersaleForm.orderItemIds =
    resolutionType === 'resolved' || resolutionType === 'reshipped'
      ? defaultIds
      : defaultIds.filter((id) => !isItemAlreadyRemade(id) && !isItemAlreadyRefunded(id))
  const tomorrow = new Date()
  tomorrow.setDate(tomorrow.getDate() + 1)
  aftersaleForm.targetProductionDate = formatLocalDateKey(tomorrow)
  if (order.value.items.length > 1 && aftersaleForm.orderItemIds.length === 0) {
    aftersaleForm.refundAmount = 0
  } else {
    aftersaleForm.refundAmount =
      aftersaleForm.orderItemIds.length > 0 &&
      aftersaleForm.orderItemIds.length < order.value.items.length
        ? calcSelectedItemsRefundAmount(aftersaleForm.orderItemIds)
        : aftersaleRemainingRefundable.value
  }
  aftersaleDialogVisible.value = true
}

const handleReshipTastingPack = async () => {
  if (!order.value) return
  try {
    const promptRes = await ElMessageBox.prompt(
      '将为该已发货试吃装新建一张 0 元免费补发单，请填写补发原因：',
      '免费补发试吃装',
      {
        confirmButtonText: '确认生成补发单',
        cancelButtonText: '取消',
        inputPlaceholder: '例如：快递延误融化，经企微确认免费补发',
        inputValidator: (val) => (val && val.trim().length > 0 ? true : '请填写补发原因'),
      }
    )
    const reason = String(promptRes.value || '').trim()
    reshipping.value = true
    const created = await orderApi.reshipOrder(order.value.id, { reason })
    const reshipNo = created?.orderNo || created?.id || ''
    reloadAll()
    emit('refresh')
    if (created?.id) {
      ElMessageBox.confirm(
        `已生成 0 元免费补发单：${reshipNo}，是否立即打开查看？`,
        '补发单已创建',
        { confirmButtonText: '查看补发单', cancelButtonText: '留在当前页', type: 'success' },
      )
        .then(() => router.push(`/orders/${created.id}`))
        .catch(() => {})
    } else {
      ElMessage.success(`已生成 0 元免费补发单：${reshipNo}`)
    }
  } catch (err: any) {
    if (err === 'cancel' || err === 'close') return
    if (err?.message) ElMessage.error(err.message)
  } finally {
    reshipping.value = false
  }
}

const submitAftersaleResolve = async () => {
  if (!order.value) return
  if (aftersaleForm.resolutionType === 'remade' && allItemsUnavailableForRemake.value) {
    ElMessage.warning('当前订单所有食谱均已重做或退款，请勿重复安排')
    return
  }
  if (
    aftersaleForm.resolutionType !== 'resolved' &&
    aftersaleForm.resolutionType !== 'reshipped' &&
    aftersaleForm.orderItemIds.length === 0
  ) {
    ElMessage.warning('请至少勾选 1 道需要处理的食谱')
    return
  }
  if (aftersaleForm.resolutionType === 'refunded') {
    if (!aftersaleForm.refundAmount || aftersaleForm.refundAmount <= 0) {
      ElMessage.warning('请输入有效的退款金额')
      return
    }
    try {
      await ElMessageBox.confirm(
        `确认原路退回 ¥${aftersaleForm.refundAmount.toFixed(2)}？该操作不可撤销。`,
        '二次确认退款',
        { type: 'warning', confirmButtonText: '确认退款', cancelButtonText: '取消' }
      )
    } catch {
      return
    }
  }
  submittingAftersale.value = true
  try {
    const res = await orderApi.resolveAftersale(order.value.id, {
      resolutionType: aftersaleForm.resolutionType,
      adminNote: aftersaleForm.adminNote.trim() || undefined,
      ...(aftersaleForm.resolutionType === 'remade' && aftersaleForm.targetProductionDate
        ? { targetProductionDate: aftersaleForm.targetProductionDate }
        : {}),
      ...(aftersaleForm.resolutionType !== 'resolved' &&
      aftersaleForm.resolutionType !== 'reshipped' &&
      aftersaleForm.orderItemIds.length > 0
        ? { orderItemIds: aftersaleForm.orderItemIds }
        : {}),
      ...(aftersaleForm.resolutionType === 'refunded'
        ? { refundAmount: aftersaleForm.refundAmount }
        : {})
    })
    if (aftersaleForm.resolutionType === 'reshipped' && res?.reshipOrderNo) {
      const targetId = res.reshipOrderId
      aftersaleDialogVisible.value = false
      reloadAll()
      emit('refresh')
      if (targetId) {
        ElMessageBox.confirm(
          `已生成 0 元免费补发单：${res.reshipOrderNo}，是否立即打开查看？`,
          '补发单已创建',
          { confirmButtonText: '查看补发单', cancelButtonText: '留在当前页', type: 'success' },
        )
          .then(() => router.push(`/orders/${targetId}`))
          .catch(() => {})
        return
      }
      ElMessage.success(`已生成 0 元免费补发单：${res.reshipOrderNo}`)
    } else if (aftersaleForm.resolutionType === 'remade' && res?.remakeOrderNo) {
      ElMessage.success(`已生成 0 元重做单：${res.remakeOrderNo}`)
    } else if (aftersaleForm.resolutionType === 'refunded') {
      ElMessage.success(`退款 ¥${aftersaleForm.refundAmount.toFixed(2)} 已发起`)
    } else {
      ElMessage.success('售后工单已处理')
    }
    aftersaleDialogVisible.value = false
    reloadAll()
    emit('refresh')
  } finally {
    submittingAftersale.value = false
  }
}

const reloadAll = () => {
  if (!orderId.value) return
  loadOrder()
  loadHistory()
  loadFinancialSummary()
}

onMounted(() => {
  reloadAll()
})

watch(orderId, (next, prev) => {
  if (next && next !== prev) {
    reloadAll()
  }
})
</script>

<style scoped>
.order-detail-page {
  padding: 0;
}

.order-detail-page.is-drawer {
  display: flex;
  flex-direction: column;
  height: 100%;
  overflow: hidden;
}

.drawer-sticky-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 14px 20px;
  border-bottom: 1px solid #ebeef5;
  background: #fff;
  flex-shrink: 0;
}

.drawer-title-group {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.drawer-header-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}

.order-detail-page.is-drawer .detail-content {
  margin-top: 0;
  padding: 16px 20px 24px;
  overflow-y: auto;
  flex: 1;
}

.order-detail-page.is-drawer .loading-container {
  padding: 24px 20px;
}

.page-title {
  font-size: 18px;
  font-weight: 600;
  color: #303133;
}

.loading-container {
  padding: 40px 0;
}

.detail-content {
  margin-top: 20px;
}

.status-card {
  margin-bottom: 20px;
}

.info-card {
  margin-bottom: 20px;
}

.card-title {
  font-size: 16px;
  font-weight: 600;
  color: #303133;
}

.card-header-with-action {
  display: flex;
  justify-content: space-between;
  align-items: center;
}

.financial-actions {
  display: flex;
  gap: 8px;
  align-items: center;
}

.adjustment-table {
  margin-top: 16px;
}

.remark-actions {
  display: flex;
  align-items: center;
  gap: 12px;
}

.sous-vide-inline {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding-right: 12px;
  border-right: 1px solid #ebeef5;
}

.sous-vide-label {
  font-size: 13px;
  font-weight: 600;
  color: #303133;
}

.remark-hint {
  margin-top: 10px;
  font-size: 13px;
  color: #909399;
}

/* 顾客备注：整段可换行，比内部备注更醒目一点，避免被漏看 */
.customer-note-text {
  white-space: pre-wrap;
  word-break: break-word;
  font-size: 14px;
  line-height: 1.7;
  color: #303133;
  padding: 8px 12px;
  border-radius: 6px;
  background-color: #f5f7fa;
  border-left: 3px solid #e6a23c;
}

.customer-note-empty {
  font-size: 14px;
  color: #909399;
}

.financial-alert {
  margin-bottom: 16px;
}

.total-price {
  font-size: 16px;
  font-weight: bold;
  color: #f56c6c;
}

.self-use-tag {
  background-color: #e6f7f7;
  border-color: #87d5d5;
  color: #0f766e;
}

.self-use-amount {
  font-size: 14px;
  font-weight: 600;
  color: #0f766e;
}

.self-use-completed-note {
  margin-left: 8px;
  font-size: 12px;
  color: #0f766e;
}

.action-card {
  margin-bottom: 20px;
}

.action-buttons {
  display: flex;
  gap: 12px;
  justify-content: center;
}

:deep(.el-descriptions) {
  margin: 0;
}

:deep(.el-page-header__content) {
  display: flex;
  align-items: center;
}
</style>
