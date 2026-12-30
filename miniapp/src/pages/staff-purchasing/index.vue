<template>
  <view class="purchasing-page" :class="{ 'has-bottom-bar': showBottomBar }">
    <!-- 顶部双视角切换：今日待买 / 采购记录 -->
    <view class="top-tab-wrap">
      <view class="top-tab-bar">
        <view
          class="top-tab-item"
          :class="{ active: activeTab === 'todo' }"
          @tap="switchTab('todo')"
        >
          <text class="top-tab-label">今日待买</text>
          <text v-if="todoBadgeCount > 0" class="top-tab-badge">
            {{ todoBadgeCount }}
          </text>
        </view>
        <view
          class="top-tab-item"
          :class="{ active: activeTab === 'records' }"
          @tap="switchTab('records')"
        >
          <text class="top-tab-label">采购记录</text>
          <text
            v-if="inTransitCount > 0"
            class="top-tab-badge"
            :class="{ alert: activeTab !== 'records' }"
          >
            待收 {{ inTransitCount }}
          </text>
        </view>
      </view>
    </view>

    <!-- ==================== Tab 1：今日待买 ==================== -->
    <view v-if="activeTab === 'todo'" class="tab-content">
      <!-- ① 制作日期切换条 -->
      <view class="date-strip-section">
        <scroll-view scroll-x class="date-chip-scroll" :show-scrollbar="false">
          <view class="date-chip-group">
            <view
              v-for="option in quickDateOptions"
              :key="option.date"
              class="date-chip"
              :class="{
                active: selectedTargetDate === option.date,
                muted: getDateChipState(option.date) === 'EMPTY',
              }"
              @tap="selectTargetDate(option.date)"
            >
              <view class="date-chip-top">
                <text class="chip-label">{{ option.label }}</text>
                <text class="chip-date">{{ option.dayText }}</text>
              </view>
              <text class="chip-meta">{{ getDateChipMeta(option.date) }}</text>
            </view>

            <picker
              class="date-chip-picker"
              mode="date"
              :start="minPickerDate"
              :value="selectedTargetDate"
              @change="onTargetDateChange"
            >
              <view class="date-chip more-date-chip" :class="{ active: isCustomDateSelected }">
                <text class="chip-label">更多日期</text>
                <text class="chip-meta">{{ customDateDisplay }}</text>
              </view>
            </picker>
          </view>
        </scroll-view>
      </view>

      <!-- ② 关联订单轻入口（日期条正下方，占一行，点开看订单明细抽屉） -->
      <view
        v-if="sourceOrders.length > 0"
        class="orders-entry-card"
        @tap="ordersDrawerVisible = true"
      >
        <view class="orders-entry-left">
          <text class="orders-entry-title">关联订单 {{ sourceOrders.length }} 笔</text>
          <text class="orders-entry-sub">{{ sourceOrdersSummaryText }}</text>
        </view>
        <text class="orders-entry-link">查看 ›</text>
      </view>

      <!-- 同日新增订单待合并提示 -->
      <view
        v-if="pendingAppendOrders.length > 0 && activeOrderList && activeOrderList.status === 'PENDING'"
        class="append-orders-card"
      >
        <view class="append-orders-copy">
          <text class="append-orders-title">
            同日新增 {{ pendingAppendOrders.length }} 笔已付款订单
          </text>
          <text class="append-orders-sub">合并后自动重算今日生产采购净缺口</text>
        </view>
        <button
          class="append-orders-btn"
          :loading="appendingOrders"
          :disabled="appendingOrders"
          @tap="handleAppendOrders"
        >
          一键合并
        </button>
      </view>

      <!-- ③ 快递在途待收货提醒条（仅有在途时显示，点此直达采购记录待收货） -->
      <view
        v-if="inTransitCount > 0"
        class="transit-banner"
        @tap="goRecordsInTransit"
      >
        <view class="transit-banner-copy">
          <view class="transit-banner-top">
            <text class="transit-banner-title">有 {{ inTransitCount }} 笔快递在途待收货</text>
            <text v-if="overdueTransitCount > 0" class="transit-overdue-tag">
              {{ overdueTransitCount }} 笔超期
            </text>
          </view>
          <text class="transit-banner-sub">点此前往采购记录确认到货入库</text>
        </view>
        <text class="transit-banner-arrow">›</text>
      </view>

      <!-- ③ 试吃装采购待办（独立于常规鲜食净缺口，不受历史记录翻页截断） -->
      <view
        v-if="pendingTastingPurchaseLists.length > 0"
        class="tasting-todo-section"
      >
        <view class="section-head">
          <view class="section-title-wrap">
            <text class="section-title tasting-todo-title">试吃装采购待办（{{ pendingTastingPurchaseLists.length }} 张）</text>
            <text class="tasting-todo-tag">不占常规排产</text>
          </view>
        </view>
        <view
          v-for="tList in pendingTastingPurchaseLists"
          :key="tList.id"
          class="tasting-todo-card"
          @tap="goPurchaseListDetail(tList.id)"
        >
          <view class="tasting-todo-copy">
            <view class="tasting-todo-top">
              <text class="tasting-todo-badge">试吃装采购</text>
              <text class="tasting-todo-name">{{ formatDateOnly(tList.targetDate || tList.createdAt) }} 试吃备货采购</text>
            </view>
            <text class="tasting-todo-sub">
              {{ Number(tList.itemCount || 0) }} 项原料 · 点此录采完成后自动生成试吃备货制作单
            </text>
          </view>
          <text class="tasting-todo-arrow">›</text>
        </view>
      </view>

      <!-- ④ 板块 1：今日生产采购净缺口 -->
      <view class="section-block">
        <view class="section-head">
          <view class="section-title-wrap">
            <text class="section-title">今日生产采购净缺口（{{ shortfallItems.length }} 项）</text>
            <text v-if="isSelectedDateCompleted" class="section-done-tag">已完成</text>
          </view>
          <text
            v-if="shortfallItems.length > 0"
            class="section-action-link"
            @tap="copyShortfallList"
          >
            复制清单
          </text>
        </view>

        <view v-if="dayLoading" class="state-card">
          <text class="state-sub">正在加载当日采购数据...</text>
        </view>

        <view v-else-if="shortfallItems.length === 0" class="state-card">
          <text class="state-title">
            {{ hasOrdersForDate ? '本日生产所需原料库存已全部覆盖' : '该日期暂无生产订单净缺口' }}
          </text>
          <text class="state-sub">
            {{
              hasOrdersForDate
                ? '可在下方展开核对库存覆盖明细，确认后直接进入生产'
                : '如需给常备原料补货，可在下方备货提醒录入采购记录'
            }}
          </text>
        </view>

        <view v-else class="card-list">
          <view
            v-for="item in shortfallItems"
            :key="item.rowKey"
            class="purchase-card"
            :class="{ muted: item.status === 'NO_PURCHASE' }"
          >
            <!-- 第 1 行：原料名 + 采购状态标签 + 基准单位需买量 -->
            <view class="card-top-row">
              <view class="card-name-wrap">
                <text class="card-name">{{ item.ingredientName }}</text>
                <text class="status-pill" :class="statusPillClass(item.status)">
                  {{ statusPillLabel(item.status) }}
                </text>
              </view>
              <text class="card-main-qty">
                {{
                  item.status === 'RECORDED'
                    ? `实买 ${fmtQty(item.recordedBaseQty)} ${item.baseUnitLabel}`
                    : `需买 ${fmtQty(item.shortageBaseQty)} ${item.baseUnitLabel}`
                }}
              </text>
            </view>

            <!-- 第 2 行：从左到右严格四列「净用量 · 生产损耗率 · 实耗率 · 当前库存」 -->
            <view class="metrics-grid">
              <view class="metric-cell">
                <text class="metric-label">净用量</text>
                <text class="metric-value">{{ fmtQty(item.netBaseQty) }} {{ item.baseUnitLabel }}</text>
              </view>
              <view class="metric-cell">
                <text class="metric-label">生产损耗率</text>
                <text class="metric-value">{{ fmtRate(item.productionLossRate) }}</text>
              </view>
              <view class="metric-cell">
                <text class="metric-label">实耗率</text>
                <text class="metric-value">{{ fmtRate(item.consumptionFactor) }}</text>
              </view>
              <view class="metric-cell align-right">
                <text class="metric-label">当前库存</text>
                <text class="metric-value">{{ fmtQty(item.onHandBaseQty) }} {{ item.baseUnitLabel }}</text>
              </view>
            </view>

            <!-- 第 3 行：记录摘要 / 手动录入与无需采购 -->
            <view class="card-action-row">
              <view class="card-action-left">
                <text
                  v-if="item.records.length > 0"
                  class="record-toggle-link"
                  @tap="toggleItemRecords(item.rowKey)"
                >
                  已录 {{ item.records.length }} 条 · ¥{{ item.recordedCost.toFixed(2) }}（{{ expandedRecordKeys[item.rowKey] ? '收起' : '明细' }}）
                </text>
                <text v-else class="record-empty-hint">
                  {{ item.status === 'NO_PURCHASE' ? '已标记无需采购' : '尚未录入采购记录' }}
                </text>
              </view>

              <view v-if="!isSelectedDateCompleted" class="card-action-right">
                <text
                  v-if="item.status === 'NO_PURCHASE'"
                  class="ghost-chip-btn"
                  @tap="handleToggleNoPurchase(item)"
                >
                  取消标记
                </text>
                <template v-else>
                  <text
                    v-if="item.records.length === 0"
                    class="text-action-btn"
                    @tap="handleToggleNoPurchase(item)"
                  >
                    无需采购
                  </text>
                  <text
                    class="soft-chip-btn"
                    @tap="openManualSheet('shortfall', item)"
                  >
                    {{ item.records.length > 0 ? '补录' : '手动录入' }}
                  </text>
                </template>
              </view>
            </view>

            <!-- 展开后的已录记录明细 -->
            <view
              v-if="expandedRecordKeys[item.rowKey] && item.records.length > 0"
              class="record-sublist"
            >
              <view
                v-for="rec in item.records"
                :key="rec.id"
                class="record-subrow"
              >
                <text class="record-subtext">
                  {{ rec.channelLabel }} · {{ fmtQty(rec.baseQty) }} {{ item.baseUnitLabel }} · ¥{{ Number(rec.actualCost || 0).toFixed(2) }}
                </text>
                <text
                  v-if="!isSelectedDateCompleted"
                  class="record-del-btn"
                  @tap="handleDeleteRecord(rec.id)"
                >
                  删除
                </text>
              </view>
            </view>
          </view>
        </view>
      </view>

      <!-- ⑤ 板块 2：库存已覆盖与补剂核对（紧跟今日生产采购净缺口正下方，默认折叠） -->
      <view v-if="coveredItems.length > 0" class="covered-card">
        <view class="covered-head" @tap="coveredExpanded = !coveredExpanded">
          <text class="covered-title">
            {{
              hasCoveredSupplement
                ? `库存已覆盖与补剂明细（${coveredItems.length} 项 · 无需日采）`
                : `库存已覆盖（${coveredItems.length} 项 · 无需购买）`
            }}
          </text>
          <text class="covered-toggle">{{ coveredExpanded ? '收起' : '展开核对' }}</text>
        </view>

        <view v-if="coveredExpanded" class="covered-list">
          <view
            v-for="item in coveredItems"
            :key="item.rowKey"
            class="covered-row-card"
          >
            <view class="covered-row-top">
              <text class="covered-row-name">{{ item.ingredientName }}</text>
              <text class="status-pill" :class="getCoveredItemBadge(item).tone">
                {{ getCoveredItemBadge(item).label }}
              </text>
            </view>
            <view class="metrics-grid compact">
              <view class="metric-cell">
                <text class="metric-label">净用量</text>
                <text class="metric-value">{{ fmtQty(item.netBaseQty) }} {{ item.baseUnitLabel }}</text>
              </view>
              <view class="metric-cell">
                <text class="metric-label">生产损耗率</text>
                <text class="metric-value">{{ fmtRate(item.productionLossRate) }}</text>
              </view>
              <view class="metric-cell">
                <text class="metric-label">实耗率</text>
                <text class="metric-value">{{ fmtRate(item.consumptionFactor) }}</text>
              </view>
              <view class="metric-cell align-right">
                <text class="metric-label">当前库存</text>
                <text class="metric-value highlight">{{ fmtQty(item.onHandBaseQty) }} {{ item.baseUnitLabel }}</text>
              </view>
            </view>
          </view>
        </view>
      </view>

      <!-- ⑥ 板块 3：备货提醒（纯基准单位极简版，涵盖所有设了安全库存的原料） -->
      <view class="section-block stockup-section">
        <view class="section-head">
          <text class="section-title">备货提醒（{{ stockupItems.length }} 项）</text>
          <text class="section-sub-hint">低于安全库存 · 不卡今日排产</text>
        </view>

        <view v-if="needsLoading && stockupItems.length === 0" class="state-card">
          <text class="state-sub">正在检查常备库存...</text>
        </view>

        <view v-else-if="stockupItems.length === 0" class="state-card">
          <text class="state-sub">当前已设安全库存的常备原料均充足</text>
        </view>

        <view v-else class="card-list">
          <view
            v-for="item in stockupItems"
            :key="item.id"
            class="purchase-card"
          >
            <view class="card-top-row">
              <view class="card-name-wrap">
                <text class="card-name">{{ item.name }}</text>
                <text
                  class="status-pill"
                  :class="item.inTransitQty > 0 ? 'pending' : 'stockup'"
                >
                  {{ item.inTransitQty > 0 ? '在途待收' : '待备货' }}
                </text>
              </view>
              <text class="card-main-qty">
                差 {{ fmtQty(item.shortageQty) }} {{ item.unitLabel }}
              </text>
            </view>

            <view class="stockup-metrics-grid">
              <view class="metric-cell">
                <text class="metric-label">当前库存</text>
                <text class="metric-value">{{ fmtQty(item.currentStock) }} {{ item.unitLabel }}</text>
              </view>
              <view class="metric-cell">
                <text class="metric-label">在途数量</text>
                <text class="metric-value">{{ fmtQty(item.inTransitQty) }} {{ item.unitLabel }}</text>
              </view>
              <view class="metric-cell align-right">
                <text class="metric-label">安全库存</text>
                <text class="metric-value">{{ fmtQty(item.safetyStock) }} {{ item.unitLabel }}</text>
              </view>
            </view>

            <view class="card-action-row end-only">
              <text
                class="soft-chip-btn"
                @tap="openManualSheet('stockup', item)"
              >
                手动录入
              </text>
            </view>
          </view>
        </view>
      </view>
    </view>

    <!-- ==================== Tab 2：采购记录（极简只读查看、确认到货、提交报销） ==================== -->
    <view v-else class="tab-content">
      <view class="record-filters">
        <scroll-view scroll-x class="record-filter-scroll" :show-scrollbar="false">
          <view class="record-filter-group">
            <view
              v-for="opt in recordFilterOptions"
              :key="opt.key"
              class="record-filter-chip"
              :class="{ active: recordFilter === opt.key }"
              @tap="recordFilter = opt.key"
            >
              <text>{{ opt.label }}</text>
            </view>
          </view>
        </scroll-view>
      </view>

      <view v-if="recordsLoading && unifiedRecords.length === 0" class="state-card">
        <text class="state-sub">正在加载采购记录...</text>
      </view>

      <view v-else-if="filteredUnifiedRecords.length === 0" class="state-card">
        <text class="state-title">当前筛选下暂无采购记录</text>
        <text class="state-sub">生产采购单与快递备货记录都会统一汇总在这里</text>
      </view>

      <view v-else class="card-list">
        <view
          v-for="rec in filteredUnifiedRecords"
          :key="rec.uid"
          class="record-card"
          :class="{ overdue: rec.isOverdue }"
          @tap="openRecordDetail(rec)"
        >
          <view class="record-top">
            <view class="record-title-wrap">
              <text class="record-kind-tag" :class="rec.kindClass">{{ rec.kindLabel }}</text>
              <text class="record-title">{{ rec.title }}</text>
            </view>
            <text class="record-date">{{ rec.dateText }}</text>
          </view>

          <view class="record-badges">
            <text class="status-pill" :class="rec.statusClass">{{ rec.statusLabel }}</text>
            <text class="status-pill" :class="rec.claimClass">{{ rec.claimLabel }}</text>
            <text v-if="rec.isOverdue" class="transit-overdue-tag">
              超期 {{ rec.overdueDays }} 天
            </text>
            <text v-else-if="rec.expectedText" class="record-expect-text">
              {{ rec.expectedText }}
            </text>
          </view>

          <text class="record-summary">{{ rec.summaryText }}</text>

          <view class="record-bottom">
            <text class="record-amount">
              {{ rec.amount > 0 ? `¥${rec.amount.toFixed(2)}` : `${rec.itemCount} 项原料` }}
            </text>
            <view class="record-bottom-actions">
              <text
                v-if="rec.canConfirmArrival"
                class="primary-mini-btn"
                @tap.stop="handleConfirmArrival(rec)"
              >
                确认到货入库
              </text>
              <text
                v-else-if="rec.canSubmitReimbursement"
                class="outline-mini-btn"
                @tap.stop="goSubmitReimbursement(rec.id)"
              >
                提交报销
              </text>
              <text v-else class="record-detail-link">查看详情 ›</text>
            </view>
          </view>
        </view>

        <view v-if="hasMoreRecords" class="load-more-bar" @tap="loadMoreUnifiedRecords">
          <text class="load-more-text">
            {{ loadingMoreRecords ? '正在加载更多记录...' : '加载更多采购记录' }}
          </text>
        </view>
        <view v-else class="load-more-bar muted">
          <text class="load-more-text">已显示全部采购记录</text>
        </view>
      </view>
    </view>

    <!-- ==================== 吸底主操作栏（仅今日待买且当日有订单时展示） ==================== -->
    <view v-if="showBottomBar" class="bottom-bar">
      <template v-if="isSelectedDateCompleted">
        <view class="bottom-dual-actions">
          <button
            v-if="activeOrderList && !activeOrderList.reimbursementId && totalRecordedCost > 0"
            class="bottom-btn secondary"
            @tap="goSubmitReimbursement(activeOrderList.id)"
          >
            去提交报销
          </button>
          <button
            v-else-if="activeOrderList"
            class="bottom-btn secondary"
            @tap="goPurchaseListDetail(activeOrderList.id)"
          >
            查看采购明细
          </button>
          <button class="bottom-btn primary" @tap="goProductionPage">
            去生产排单 ›
          </button>
        </view>
      </template>

      <template v-else>
        <view class="bottom-progress-row">
          <text class="bottom-progress-text">
            {{
              shortfallItems.length === 0
                ? `本日 ${sourceOrders.length} 笔订单库存已全部够用`
                : `已处理 ${handledShortfallCount}/${shortfallItems.length} 项`
            }}
          </text>
          <text class="bottom-spent-text">
            已录实付 ¥{{ totalRecordedCost.toFixed(2) }}
          </text>
        </view>
        <view class="bottom-progress-track">
          <view class="bottom-progress-fill" :style="{ width: handledPercent + '%' }"></view>
        </view>
        <button
          class="bottom-btn"
          :class="pendingShortfallCount === 0 ? 'primary' : 'warn'"
          :loading="completingDay"
          :disabled="completingDay"
          @tap="handleCompleteDayTap"
        >
          {{
            shortfallItems.length === 0
              ? '确认库存已够 · 进入生产'
              : pendingShortfallCount === 0
                ? '确认采购到位 · 入库并进入生产'
                : `确认采购到位 · 进入生产（还差 ${pendingShortfallCount} 项）`
          }}
        </button>
      </template>
    </view>

    <!-- ==================== 抽屉 1：今日关联订单明细 ==================== -->
    <view
      v-if="ordersDrawerVisible"
      class="sheet-mask"
      @tap="ordersDrawerVisible = false"
    >
      <view class="sheet-panel" @tap.stop>
        <view class="sheet-head">
          <view class="sheet-head-copy">
            <text class="sheet-title">{{ selectedDateLabel }}关联订单（{{ sourceOrders.length }} 笔）</text>
            <text class="sheet-sub">合计净重 {{ fmtQty(totalSourceOrderWeightG) }} g · 本页原料缺口由以下订单汇总</text>
          </view>
          <text class="sheet-close" @tap="ordersDrawerVisible = false">关闭</text>
        </view>

        <scroll-view scroll-y class="sheet-scroll">
          <view class="orders-drawer-list">
            <view
              v-for="order in sourceOrders"
              :key="order.id"
              class="order-drawer-card"
            >
              <view class="order-drawer-top">
                <text class="order-drawer-no">{{ order.orderNo || formatShortOrderId(order.id) }}</text>
                <text class="status-pill done">{{ formatOrderStatus(order.status) }}</text>
              </view>
              <view class="order-drawer-bottom">
                <text class="order-drawer-info">
                  狗狗：{{ order.dogName || '未命名' }} · {{ (order.recipeNames || []).join('、') || '鲜食食谱' }}
                </text>
                <text v-if="order.totalNetWeightG" class="order-drawer-weight">
                  {{ fmtQty(order.totalNetWeightG) }} g
                </text>
              </view>
            </view>
          </view>
        </scroll-view>
      </view>
    </view>

    <!-- ==================== 抽屉 2：手动录入采购记录（共用：生产净缺口 + 备货提醒） ==================== -->
    <view
      v-if="manualSheet.visible"
      class="sheet-mask"
      @tap="closeManualSheet"
    >
      <view class="sheet-panel" @tap.stop>
        <view class="sheet-head">
          <view class="sheet-head-copy">
            <text class="sheet-title">手动录入 · {{ manualSheet.ingredientName }}</text>
            <text class="sheet-sub">按基准单位（{{ manualSheet.unitLabel }}）填写实际采购数量与金额</text>
          </view>
          <text class="sheet-close" @tap="closeManualSheet">关闭</text>
        </view>

        <view class="manual-form">
          <view class="manual-input-grid">
            <view class="manual-field">
              <text class="manual-label">实买数量（{{ manualSheet.unitLabel }}）</text>
              <input
                v-model="manualSheet.quantity"
                class="manual-input"
                type="digit"
                placeholder="填写数量"
              />
            </view>
            <view class="manual-field">
              <text class="manual-label">实付金额（元）</text>
              <input
                v-model="manualSheet.actualCost"
                class="manual-input"
                type="digit"
                placeholder="填写金额"
              />
            </view>
          </view>

          <view class="manual-channel-section">
            <text class="manual-label">购买渠道</text>
            <view class="channel-chip-group">
              <view
                v-for="ch in quickChannels"
                :key="ch"
                class="channel-chip"
                :class="{ active: manualSheet.channel === ch }"
                @tap="manualSheet.channel = ch"
              >
                <text>{{ ch }}</text>
              </view>
            </view>
          </view>

          <view
            class="channel-flow-note"
            :class="isExpressChannel(manualSheet.channel) ? 'express' : 'instant'"
          >
            <text>
              {{
                manualSheet.source === 'shortfall'
                  ? '保存后该原料状态将变为「已采购」，确认采购到位后统一入库'
                  : isExpressChannel(manualSheet.channel)
                    ? '快递渠道：保存后先记为「快递在途」，签收后再写入库存'
                    : '现买渠道：保存后立即按实买数量写入库存'
              }}
            </text>
          </view>

          <button
            class="bottom-btn primary"
            :loading="savingManual"
            :disabled="savingManual"
            @tap="submitManualRecord"
          >
            保存采购记录
          </button>
        </view>
      </view>
    </view>

    <!-- ==================== 抽屉 3：存在未处理项时的确认完成弹窗 ==================== -->
    <view
      v-if="completeConfirmVisible"
      class="sheet-mask"
      @tap="completeConfirmVisible = false"
    >
      <view class="sheet-panel" @tap.stop>
        <view class="sheet-head">
          <view class="sheet-head-copy">
            <text class="sheet-title">还有 {{ pendingShortfallCount }} 项未录入采购记录</text>
            <text class="sheet-sub">
              待采购原料：{{ pendingShortfallNames }}。如实际无需购买可直接跳过并进入生产，否则建议先补录。
            </text>
          </view>
          <text class="sheet-close" @tap="completeConfirmVisible = false">关闭</text>
        </view>
        <view class="bottom-dual-actions">
          <button
            class="bottom-btn secondary"
            @tap="completeConfirmVisible = false"
          >
            回去补录
          </button>
          <button
            class="bottom-btn primary"
            :loading="completingDay"
            :disabled="completingDay"
            @tap="executeCompleteDay(true)"
          >
            跳过未录项并进生产
          </button>
        </view>
      </view>
    </view>

    <!-- ==================== 抽屉 4：完成采购进入生产后的快捷指引 ==================== -->
    <view
      v-if="completeDoneVisible"
      class="sheet-mask"
      @tap="completeDoneVisible = false"
    >
      <view class="sheet-panel" @tap.stop>
        <view class="sheet-head">
          <view class="sheet-head-copy">
            <text class="sheet-title">今日采购已到位，已解锁生产</text>
            <text class="sheet-sub">
              已完成采购入库并解除生产排单门禁，你可以直接去排产或提交本次报销。
            </text>
          </view>
          <text class="sheet-close" @tap="completeDoneVisible = false">关闭</text>
        </view>
        <view class="bottom-dual-actions">
          <button
            v-if="completedListIdForDone && completedCostForDone > 0"
            class="bottom-btn secondary"
            @tap="goSubmitReimbursement(completedListIdForDone)"
          >
            去提交报销
          </button>
          <button class="bottom-btn primary" @tap="goProductionPage">
            去生产排单 ›
          </button>
        </view>
      </view>
    </view>
  </view>
</template>

<script setup lang="ts">
import { computed, reactive, ref } from 'vue';
import { onLoad, onReachBottom, onShow } from '@dcloudio/uni-app';
import { getStoredUser } from '../../utils/account';
import {
  getCoveredItemBadge,
  partitionDailyPurchaseItems,
} from './day-item-buckets';
import {
  addOrdersToList,
  addPurchaseRecord,
  batchMarkPurchaseItemsNoPurchase,
  clearPurchaseItemNoPurchase,
  completePurchase,
  confirmReplenishmentArrival,
  deletePurchaseRecord,
  generatePurchaseList,
  getPurchaseListDetail,
  getPurchaseLists,
  listInventoryNeeds,
  listReplenishmentRecords,
  markPurchaseItemNoPurchase,
  previewPurchaseList,
  quickManualReplenishment,
  startPurchase,
  type InventoryNeedItem,
} from './api/purchasing';

interface DateOption {
  label: string;
  date: string;
  dayText: string;
}

interface DateChipSummary {
  state: 'EMPTY' | 'PREVIEW' | 'PENDING' | 'COMPLETED';
  orderCount: number;
  pendingCount: number;
}

interface SourceOrderItem {
  id: string;
  orderNo: string | null;
  dogName: string | null;
  recipeNames: string[];
  totalNetWeightG?: number;
  status?: string | null;
}

interface DisplayRecord {
  id: string;
  channelLabel: string;
  baseQty: number;
  actualCost: number;
}

interface DisplayShortfallItem {
  rowKey: string;
  purchaseItemId?: string;
  ingredientId: string;
  ingredientName: string;
  procurementSkuId?: string;
  type: 'FOOD' | 'SUPPLEMENT' | 'PACKAGING';
  baseUnitLabel: string;
  netBaseQty: number;
  productionLossRate: number;
  consumptionFactor: number;
  grossBaseQty: number;
  onHandBaseQty: number;
  shortageBaseQty: number;
  status: 'PENDING' | 'RECORDED' | 'NO_PURCHASE';
  records: DisplayRecord[];
  recordedBaseQty: number;
  recordedCost: number;
}

interface DisplayStockupItem {
  id: string;
  name: string;
  unitLabel: string;
  currentStock: number;
  inTransitQty: number;
  safetyStock: number;
  shortageQty: number;
}

interface UnifiedRecordItem {
  uid: string;
  id: string;
  source: 'ORDER_DEMAND' | 'REPLENISHMENT';
  kindLabel: string;
  kindClass: 'instant' | 'express' | 'tasting';
  title: string;
  dateText: string;
  sortTs: number;
  statusKey: 'PENDING' | 'IN_TRANSIT' | 'COMPLETED';
  statusLabel: string;
  statusClass: 'pending' | 'transit' | 'done';
  claimKey: 'UNSUBMITTED' | 'SUBMITTED' | 'REIMBURSED';
  claimLabel: string;
  claimClass: 'warn' | 'pending' | 'muted';
  isOverdue: boolean;
  overdueDays: number;
  expectedText: string;
  summaryText: string;
  amount: number;
  itemCount: number;
  canConfirmArrival: boolean;
  canSubmitReimbursement: boolean;
}

type RecordFilterKey = 'ALL' | 'PENDING' | 'IN_TRANSIT' | 'UNSUBMITTED' | 'COMPLETED';

const quickChannels = ['盒马', '山姆', '永辉', '沃尔玛', '菜场', '淘宝', '京东', 'iHerb'];

const getLocalDateString = (offsetDays = 0): string => {
  const date = new Date();
  date.setDate(date.getDate() + offsetDays);
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};

const formatShortDay = (dateStr: string): string => {
  const parts = String(dateStr || '').split('-');
  return parts.length === 3 ? `${parts[1]}/${parts[2]}` : dateStr;
};

const formatDateOnly = (value?: string | null): string => {
  if (!value) return '';
  return String(value).slice(0, 10);
};

const isExpressChannel = (channel: string): boolean => {
  return /淘宝|天猫|京东|iherb|跨境|拼多多|考拉|网易严选|快递/i.test(channel || '');
};

const todayString = ref(getLocalDateString(0));
const minPickerDate = computed(() => getLocalDateString(-30));
const selectedTargetDate = ref(todayString.value);
const activeTab = ref<'todo' | 'records'>('todo');
const recordFilter = ref<RecordFilterKey>('ALL');

const quickDateOptions = computed<DateOption[]>(() => [
  { label: '今天', date: getLocalDateString(0), dayText: formatShortDay(getLocalDateString(0)) },
  { label: '明天', date: getLocalDateString(1), dayText: formatShortDay(getLocalDateString(1)) },
  { label: '后天', date: getLocalDateString(2), dayText: formatShortDay(getLocalDateString(2)) },
]);

const isCustomDateSelected = computed(() => {
  return !quickDateOptions.value.some((opt) => opt.date === selectedTargetDate.value);
});

const customDateDisplay = computed(() => {
  return isCustomDateSelected.value ? formatShortDay(selectedTargetDate.value) : '选日期';
});

const selectedDateLabel = computed(() => {
  const match = quickDateOptions.value.find((opt) => opt.date === selectedTargetDate.value);
  return match ? `${match.label}（${match.dayText}）` : `${selectedTargetDate.value} `;
});

const dateSummaries = ref<Record<string, DateChipSummary>>({});
const dayLoading = ref(false);
const activeOrderList = ref<any>(null);
const previewData = ref<any>(null);
const pendingAppendOrders = ref<Array<{ orderId: string; targetProductionDate: string }>>([]);
const appendingOrders = ref(false);
const coveredExpanded = ref(false);
const expandedRecordKeys = reactive<Record<string, boolean>>({});
const ordersDrawerVisible = ref(false);
const completeConfirmVisible = ref(false);
const completeDoneVisible = ref(false);
const completedListIdForDone = ref('');
const completedCostForDone = ref(0);
const completingDay = ref(false);

const needsLoading = ref(false);
const rawNeeds = ref<InventoryNeedItem[]>([]);

const recordsLoading = ref(false);
const loadingMoreRecords = ref(false);
const orderDemandLists = ref<any[]>([]);
const pendingTastingPurchaseLists = ref<any[]>([]);
const replenishmentRecords = ref<any[]>([]);
const inTransitReplenishmentRecords = ref<any[]>([]);
const odPage = ref(1);
const odTotal = ref(0);
const repPage = ref(1);
const repTotal = ref(0);
const RECORDS_PAGE_SIZE = 30;

const storedUser = getStoredUser();
const currentUserId = String(storedUser?.id || storedUser?.user?.id || '');
const currentRole = String(
  storedUser?.role || storedUser?.user?.role || '',
).toUpperCase();
const isAdminUser = currentRole === 'ADMIN';

const savingManual = ref(false);
const manualSheet = reactive<{
  visible: boolean;
  source: 'shortfall' | 'stockup';
  ingredientId: string;
  ingredientName: string;
  purchaseItemId?: string;
  procurementSkuId?: string;
  unitLabel: string;
  quantity: string;
  actualCost: string;
  channel: string;
}>({
  visible: false,
  source: 'shortfall',
  ingredientId: '',
  ingredientName: '',
  purchaseItemId: undefined,
  procurementSkuId: undefined,
  unitLabel: 'g',
  quantity: '',
  actualCost: '',
  channel: '盒马',
});

// ==================== 基准单位转换与列表归一化 ====================

const formatCanonicalUnitLabel = (unit?: string | null): string => {
  const text = String(unit || '').trim();
  if (!text) return 'g';
  const lower = text.toLowerCase();
  if (lower === '克' || lower === 'g') return 'g';
  if (lower === '毫升' || lower === 'ml') return 'ml';
  return text;
};

const normalizeUnitLabel = (item: any): string => {
  if (item?.baseUnitLabel) return formatCanonicalUnitLabel(item.baseUnitLabel);
  const type = String(item?.type || 'FOOD').toUpperCase();
  const baseUnit = String(item?.ingredientBaseUnit || item?.ingredient?.baseUnit || '').toUpperCase();
  if (type === 'FOOD') {
    if (baseUnit === 'ML') return 'ml';
    if (baseUnit === 'PCS') return formatCanonicalUnitLabel(item?.displayUnit || '个');
    return 'g';
  }
  return formatCanonicalUnitLabel(
    item?.displayUnit || item?.quantityUnit || (baseUnit === 'ML' ? 'ml' : baseUnit === 'PCS' ? '个' : 'g'),
  );
};

const toBaseFallback = (item: any, qty: number): number => {
  const num = Number(qty || 0);
  if (!Number.isFinite(num) || num <= 0) return 0;
  const type = String(item?.type || 'FOOD').toUpperCase();
  const unit = String(item?.quantityUnit || '').toLowerCase();
  if (type === 'FOOD' && (unit === 'kg' || unit === '千克' || unit === '公斤')) {
    const grams = num * 1000;
    const baseUnit = String(item?.ingredientBaseUnit || item?.ingredient?.baseUnit || '').toUpperCase();
    const density = Number(item?.foodDensityGPerMl || item?.ingredient?.properties?.density_g_per_ml || 0);
    if (baseUnit === 'ML' && density > 0) return Math.round((grams / density) * 10) / 10;
    return Math.round(grams * 10) / 10;
  }
  return Math.round(num * 10) / 10;
};

const normalizedDayItems = computed<DisplayShortfallItem[]>(() => {
  const sourceItems: any[] = activeOrderList.value
    ? activeOrderList.value.items || []
    : previewData.value?.items || [];

  return sourceItems.map((raw: any, index: number) => {
    const type = String(raw.type || 'FOOD').toUpperCase() as 'FOOD' | 'SUPPLEMENT' | 'PACKAGING';
    const baseUnitLabel = normalizeUnitLabel(raw);
    const grossBaseQty =
      raw.grossBaseQuantity !== undefined
        ? Number(raw.grossBaseQuantity)
        : toBaseFallback(raw, Number(raw.grossQuantityNeeded ?? raw.quantityNeeded ?? 0));
    const shortageBaseQty =
      raw.shortageBaseQuantity !== undefined
        ? Number(raw.shortageBaseQuantity)
        : toBaseFallback(raw, Number(raw.purchaseShortageQuantity ?? raw.quantityNeeded ?? 0));
    const onHandBaseQty =
      raw.onHandBaseQuantity !== undefined
        ? Number(raw.onHandBaseQuantity)
        : toBaseFallback(raw, Number(raw.onHandQuantity ?? 0));
    const productionLossRate =
      Number(raw.productionLossRate) > 0
        ? Number(raw.productionLossRate)
        : type === 'FOOD'
          ? 1.05
          : 1;
    const consumptionFactor =
      Number(raw.consumptionFactor) > 0 ? Number(raw.consumptionFactor) : 1;
    const netBaseQty =
      raw.netBaseQuantity !== undefined
        ? Number(raw.netBaseQuantity)
        : Math.round((grossBaseQty / Math.max(productionLossRate * consumptionFactor, 0.0001)) * 10) / 10;

    const rawRecords: any[] = Array.isArray(raw.records) ? raw.records : [];
    const records: DisplayRecord[] = rawRecords.map((r: any) => ({
      id: r.id,
      channelLabel: r.purchaseChannelName || r.purchaseChannel || '现买',
      baseQty: Number(r.actualBaseQuantity ?? r.actualQuantity ?? 0),
      actualCost: Number(r.actualCost ?? 0),
    }));
    const recordedBaseQty = records.reduce((s, r) => s + r.baseQty, 0);
    const recordedCost = records.reduce((s, r) => s + r.actualCost, 0);

    // 预览态与建单态保持一致：补剂走下方「备货提醒」长期管理，在日采清单中默认按无需采购处理，避免建单瞬间状态跳变
    let status: 'PENDING' | 'RECORDED' | 'NO_PURCHASE' = 'PENDING';
    if (records.length > 0) status = 'RECORDED';
    else if (raw.noPurchaseNeeded || (!activeOrderList.value && type === 'SUPPLEMENT' && shortageBaseQty > 0.001)) {
      status = 'NO_PURCHASE';
    }

    return {
      rowKey: raw.id || `${raw.ingredientId}-${index}`,
      purchaseItemId: raw.id,
      ingredientId: raw.ingredientId,
      ingredientName: raw.ingredientName || raw.ingredient?.name || '未知原料',
      procurementSkuId: raw.procurementSkuId || undefined,
      type,
      baseUnitLabel,
      netBaseQty,
      productionLossRate,
      consumptionFactor,
      grossBaseQty,
      onHandBaseQty,
      shortageBaseQty,
      status,
      records,
      recordedBaseQty,
      recordedCost,
    };
  });
});

const partitionedDayItems = computed(() =>
  partitionDailyPurchaseItems(normalizedDayItems.value),
);

const shortfallItems = computed(() => partitionedDayItems.value.shortfallItems);

const coveredItems = computed(() => partitionedDayItems.value.coveredItems);

const hasCoveredSupplement = computed(() =>
  coveredItems.value.some((item) => item.type === 'SUPPLEMENT'),
);

const sourceOrders = computed<SourceOrderItem[]>(() => {
  if (activeOrderList.value && Array.isArray(activeOrderList.value.sourceOrders)) {
    return activeOrderList.value.sourceOrders;
  }
  if (previewData.value && Array.isArray(previewData.value.sourceOrders)) {
    return previewData.value.sourceOrders;
  }
  const fallbackIds: string[] =
    activeOrderList.value?.sourceOrderIds ||
    (previewData.value?.affectedOrders || []).map((o: any) => o.orderId) ||
    [];
  return fallbackIds.map((id) => ({
    id,
    orderNo: null,
    dogName: null,
    recipeNames: [],
  }));
});

const totalSourceOrderWeightG = computed(() =>
  sourceOrders.value.reduce((s, o) => s + Number(o.totalNetWeightG || 0), 0),
);

const sourceOrdersSummaryText = computed(() => {
  const names = sourceOrders.value
    .map((o) => o.dogName)
    .filter((n): n is string => Boolean(n));
  const weightText =
    totalSourceOrderWeightG.value > 0
      ? `合计净重 ${fmtQty(totalSourceOrderWeightG.value)} g`
      : '';
  const dogText =
    names.length > 0
      ? `${names.slice(0, 2).join('、')}${names.length > 2 ? '等' : ''}`
      : '';
  return [weightText, dogText].filter(Boolean).join(' · ') || '点此查看订单列表';
});

const hasOrdersForDate = computed(() => sourceOrders.value.length > 0);
const isSelectedDateCompleted = computed(
  () => activeOrderList.value?.status === 'COMPLETED' && pendingAppendOrders.value.length === 0,
);

const handledShortfallCount = computed(
  () =>
    shortfallItems.value.filter(
      (i) => i.status === 'RECORDED' || i.status === 'NO_PURCHASE',
    ).length,
);

const pendingShortfallCount = computed(
  () => shortfallItems.value.length - handledShortfallCount.value,
);

const pendingShortfallNames = computed(() =>
  shortfallItems.value
    .filter((i) => i.status === 'PENDING')
    .map((i) => i.ingredientName)
    .join('、'),
);

const totalRecordedCost = computed(() =>
  shortfallItems.value.reduce((s, i) => s + i.recordedCost, 0),
);

const handledPercent = computed(() => {
  if (shortfallItems.value.length === 0) return 100;
  return Math.round((handledShortfallCount.value / shortfallItems.value.length) * 100);
});

const showBottomBar = computed(
  () => activeTab.value === 'todo' && !dayLoading.value && hasOrdersForDate.value,
);

// ==================== 备货提醒（纯基准单位极简版） ====================

const stockupItems = computed<DisplayStockupItem[]>(() =>
  rawNeeds.value
    .map((item) => {
      const currentStock = Number(item.currentStock ?? 0);
      const inTransitQty = Number(item.replenishmentInTransitBaseQuantity ?? 0);
      const safetyStock = Number(item.safetyStock ?? item.reorderPoint ?? item.targetStock ?? 0);
      const shortageQty = Number(
        item.netShortageBaseQuantity ??
          Math.max(0, safetyStock - currentStock - inTransitQty),
      );
      return {
        id: item.id,
        name: item.name,
        unitLabel: formatCanonicalUnitLabel(item.stockUnitLabel || 'g'),
        currentStock,
        inTransitQty,
        safetyStock,
        shortageQty,
      };
    })
    .filter((item) => item.shortageQty > 0.001),
);

const todoBadgeCount = computed(
  () =>
    pendingShortfallCount.value +
    stockupItems.value.length +
    pendingTastingPurchaseLists.value.length,
);

// ==================== 统一采购记录时间线 ====================

const resolveClaimBadge = (
  reimbursementId?: string | null,
  reimbursementStatus?: string | null,
): {
  claimKey: 'UNSUBMITTED' | 'SUBMITTED' | 'REIMBURSED';
  claimLabel: string;
  claimClass: 'warn' | 'pending' | 'muted';
} => {
  const status = String(reimbursementStatus || '').toUpperCase();
  if (!reimbursementId && !status) {
    return { claimKey: 'UNSUBMITTED', claimLabel: '未报销', claimClass: 'warn' };
  }
  if (status === 'REIMBURSED') {
    return { claimKey: 'REIMBURSED', claimLabel: '已报销', claimClass: 'muted' };
  }
  if (status === 'REJECTED' || status === 'REQUIRES_RESUBMIT') {
    return { claimKey: 'SUBMITTED', claimLabel: '需重提', claimClass: 'warn' };
  }
  return { claimKey: 'SUBMITTED', claimLabel: '报销中', claimClass: 'pending' };
};

const computeOverdueDays = (expectedDeliveryAt?: string | null): number => {
  if (!expectedDeliveryAt) return 0;
  const expected = new Date(expectedDeliveryAt);
  if (Number.isNaN(expected.getTime())) return 0;
  // 与详情页口径一致：超过预计到货当天 24:00 才算超期
  const endOfDay = new Date(
    expected.getFullYear(),
    expected.getMonth(),
    expected.getDate() + 1,
    0,
    0,
    0,
    0,
  ).getTime();
  const nowTs = Date.now();
  if (nowTs < endOfDay) return 0;
  return Math.max(1, Math.floor((nowTs - endOfDay) / (24 * 3600 * 1000)) + 1);
};

const unifiedRecords = computed<UnifiedRecordItem[]>(() => {
  const listA: UnifiedRecordItem[] = (orderDemandLists.value || [])
    .map((l: any) => {
      const isTasting = Boolean(l.isTastingPack || l.sourceTastingPackPlanId);
      const isPending = l.status === 'PENDING';
      const claim = resolveClaimBadge(l.reimbursementId, l.reimbursementStatus);
      const dateStr = formatDateOnly(l.targetDate || l.createdAt);
      const ts = new Date(l.createdAt || l.targetDate || 0).getTime();
      const amount = Number(l.totalActualCost ?? 0);
      return {
        uid: `od-${l.id}`,
        id: l.id,
        source: 'ORDER_DEMAND',
        kindLabel: isTasting ? '试吃装采购' : '现买',
        kindClass: isTasting ? 'tasting' : 'instant',
        title: isTasting ? `${dateStr} 试吃装采购` : `${dateStr} 生产采购`,
        dateText: dateStr,
        sortTs: Number.isFinite(ts) ? ts : 0,
        statusKey: isPending ? 'PENDING' : 'COMPLETED',
        statusLabel: isPending ? '进行中' : '已入库',
        statusClass: isPending ? 'pending' : 'done',
        claimKey: claim.claimKey,
        claimLabel: claim.claimLabel,
        claimClass: claim.claimClass,
        isOverdue: false,
        overdueDays: 0,
        expectedText: '',
        summaryText: `${Number(l.itemCount || 0)} 项原料${Number(l.recordsCount || 0) > 0 ? ` · 已录 ${l.recordsCount} 条` : ''}`,
        amount,
        itemCount: Number(l.itemCount || 0),
        canConfirmArrival: false,
        canSubmitReimbursement:
          !isPending && claim.claimKey === 'UNSUBMITTED' && amount > 0,
      };
    });

  // 合并全量在途包裹 + 分页历史补货记录，确保超期跨国包裹不会因排在 30 条外被漏计
  const repMap = new Map<string, any>();
  for (const r of replenishmentRecords.value || []) {
    if (r?.id && !r.voidedAt) repMap.set(r.id, r);
  }
  for (const r of inTransitReplenishmentRecords.value || []) {
    if (r?.id && !r.voidedAt) repMap.set(r.id, r);
  }

  const listB: UnifiedRecordItem[] = Array.from(repMap.values()).map((r: any) => {
    const isInTransit = !r.arrivedAt;
    const overdueDays = isInTransit ? computeOverdueDays(r.expectedDeliveryAt) : 0;
    const isOverdue = overdueDays > 0;
    const channel = r.channel || '备货采购';
    const express = isExpressChannel(channel) || isInTransit;
    const claim = resolveClaimBadge(r.reimbursementId, r.reimbursementStatus);
    const dateStr = formatDateOnly(r.orderPlacedAt || r.createdAt);
    const ts = new Date(r.createdAt || r.orderPlacedAt || 0).getTime();
    const amount = Number(r.paidAmount ?? r.reimbursementAmount ?? 0);
    const canOperateRow =
      isAdminUser || !r.createdById || r.createdById === currentUserId;
    return {
      uid: `rep-${r.id}`,
      id: r.id,
      source: 'REPLENISHMENT',
      kindLabel: express ? '网购' : '现买',
      kindClass: express ? 'express' : 'instant',
      title: channel,
      dateText: dateStr,
      sortTs: Number.isFinite(ts) ? ts : 0,
      statusKey: isInTransit ? 'IN_TRANSIT' : 'COMPLETED',
      statusLabel: isInTransit ? '快递在途' : '已入库',
      statusClass: isInTransit ? 'transit' : 'done',
      claimKey: claim.claimKey,
      claimLabel: claim.claimLabel,
      claimClass: claim.claimClass,
      isOverdue,
      overdueDays,
      expectedText:
        isInTransit && !isOverdue && r.expectedDeliveryAt
          ? `预计 ${formatDateOnly(r.expectedDeliveryAt)} 到`
          : '',
      summaryText: `${Number(r.itemCount || 0)} 项备货原料${r.orderNo ? ` · #${String(r.orderNo).slice(-6)}` : ''}`,
      amount,
      itemCount: Number(r.itemCount || 0),
      canConfirmArrival: isInTransit && canOperateRow,
      canSubmitReimbursement:
        !isInTransit && claim.claimKey === 'UNSUBMITTED' && amount > 0 && canOperateRow,
    };
  });

  return [...listA, ...listB].sort((a, b) => b.sortTs - a.sortTs);
});

const hasMoreRecords = computed(
  () =>
    orderDemandLists.value.length < odTotal.value ||
    replenishmentRecords.value.length < repTotal.value,
);

const inTransitCount = computed(
  () => unifiedRecords.value.filter((r) => r.statusKey === 'IN_TRANSIT').length,
);

const overdueTransitCount = computed(
  () => unifiedRecords.value.filter((r) => r.isOverdue).length,
);

const recordFilterOptions = computed<Array<{ key: RecordFilterKey; label: string }>>(() => [
  { key: 'ALL', label: '全部' },
  { key: 'PENDING', label: '进行中' },
  { key: 'IN_TRANSIT', label: `待收货(${inTransitCount.value})` },
  { key: 'UNSUBMITTED', label: '未报销' },
  { key: 'COMPLETED', label: '已入库' },
]);

const filteredUnifiedRecords = computed(() =>
  unifiedRecords.value.filter((r) => {
    if (recordFilter.value === 'ALL') return true;
    if (recordFilter.value === 'PENDING') return r.statusKey === 'PENDING';
    if (recordFilter.value === 'IN_TRANSIT') return r.statusKey === 'IN_TRANSIT';
    if (recordFilter.value === 'UNSUBMITTED') return r.claimKey === 'UNSUBMITTED';
    if (recordFilter.value === 'COMPLETED') return r.statusKey === 'COMPLETED';
    return true;
  }),
);

// ==================== 数据加载 ====================

const loadDateSummary = async (dateStr: string) => {
  try {
    const [listsRes, prevRes] = await Promise.all([
      getPurchaseLists({
        kind: 'ORDER_DEMAND',
        startDate: dateStr,
        endDate: dateStr,
        page: 1,
        pageSize: 10,
      }),
      previewPurchaseList({ startDate: dateStr }),
    ]);
    const regularLists = ((listsRes as any)?.data?.list || []).filter(
      (l: any) => !l.sourceTastingPackPlanId && !l.isTastingPack,
    );
    const pendingList = regularLists.find((l: any) => l.status === 'PENDING');
    const completedList = regularLists.find((l: any) => l.status === 'COMPLETED');
    const previewOrders = (prevRes as any)?.data?.affectedOrders || [];
    const previewItems = (prevRes as any)?.data?.items || [];

    if (pendingList) {
      const pendingCount =
        typeof pendingList.pendingShortfallCount === 'number'
          ? pendingList.pendingShortfallCount
          : Number(pendingList.itemCount || 0);
      dateSummaries.value = {
        ...dateSummaries.value,
        [dateStr]: {
          state: 'PENDING',
          orderCount: (pendingList.sourceOrderIds || []).length || previewOrders.length,
          pendingCount,
        },
      };
    } else if (previewOrders.length > 0) {
      const shortageCount = previewItems.filter(
        (i: any) =>
          String(i.type || 'FOOD').toUpperCase() !== 'SUPPLEMENT' &&
          Number(i.shortageBaseQuantity ?? i.purchaseShortageQuantity ?? i.quantityNeeded ?? 0) > 0.001,
      ).length;
      dateSummaries.value = {
        ...dateSummaries.value,
        [dateStr]: {
          state: 'PREVIEW',
          orderCount: previewOrders.length,
          pendingCount: shortageCount,
        },
      };
    } else if (completedList) {
      dateSummaries.value = {
        ...dateSummaries.value,
        [dateStr]: {
          state: 'COMPLETED',
          orderCount: (completedList.sourceOrderIds || []).length,
          pendingCount: 0,
        },
      };
    } else {
      dateSummaries.value = {
        ...dateSummaries.value,
        [dateStr]: { state: 'EMPTY', orderCount: 0, pendingCount: 0 },
      };
    }
  } catch (error) {
    console.error('加载日期概览失败', dateStr, error);
  }
};

const loadSelectedDayData = async () => {
  dayLoading.value = true;
  const targetDate = selectedTargetDate.value;
  try {
    const [listsRes, prevRes] = await Promise.all([
      getPurchaseLists({
        kind: 'ORDER_DEMAND',
        startDate: targetDate,
        endDate: targetDate,
        page: 1,
        pageSize: 10,
      }),
      previewPurchaseList({ startDate: targetDate }),
    ]);
    const regularLists = ((listsRes as any)?.data?.list || []).filter(
      (l: any) => !l.sourceTastingPackPlanId && !l.isTastingPack,
    );
    const pendingList = regularLists.find((l: any) => l.status === 'PENDING');
    const completedList = regularLists.find((l: any) => l.status === 'COMPLETED');
    const prev = (prevRes as any)?.data || null;
    previewData.value = prev;

    if (pendingList) {
      const detailRes: any = await getPurchaseListDetail(pendingList.id);
      activeOrderList.value = detailRes?.data || null;
      const existingOrderIds = new Set(activeOrderList.value?.sourceOrderIds || []);
      pendingAppendOrders.value = (prev?.affectedOrders || []).filter(
        (o: any) => o?.orderId && !existingOrderIds.has(o.orderId),
      );
    } else if ((prev?.affectedOrders || []).length > 0) {
      activeOrderList.value = null;
      pendingAppendOrders.value = [];
    } else if (completedList) {
      const detailRes: any = await getPurchaseListDetail(completedList.id);
      activeOrderList.value = detailRes?.data || null;
      pendingAppendOrders.value = [];
    } else {
      activeOrderList.value = null;
      pendingAppendOrders.value = [];
    }

    // 同步当前日期胶囊状态
    const orderCount = sourceOrders.value.length;
    dateSummaries.value = {
      ...dateSummaries.value,
      [targetDate]: isSelectedDateCompleted.value
        ? { state: 'COMPLETED', orderCount, pendingCount: 0 }
        : activeOrderList.value
          ? { state: 'PENDING', orderCount, pendingCount: pendingShortfallCount.value }
          : orderCount > 0
            ? { state: 'PREVIEW', orderCount, pendingCount: pendingShortfallCount.value }
            : { state: 'EMPTY', orderCount: 0, pendingCount: 0 },
    };
  } catch (error) {
    console.error('加载当日采购失败', error);
    uni.showToast({ title: '加载当日采购失败', icon: 'none' });
  } finally {
    dayLoading.value = false;
  }
};

const loadStockupNeeds = async () => {
  needsLoading.value = true;
  try {
    rawNeeds.value = await listInventoryNeeds();
  } catch (error) {
    console.error('加载备货提醒失败', error);
  } finally {
    needsLoading.value = false;
  }
};

const loadUnifiedRecords = async () => {
  recordsLoading.value = true;
  try {
    odPage.value = 1;
    repPage.value = 1;
    const [odRes, repRes, transitRes] = await Promise.all([
      getPurchaseLists({ kind: 'ORDER_DEMAND', page: 1, pageSize: RECORDS_PAGE_SIZE }),
      listReplenishmentRecords({ page: 1, pageSize: RECORDS_PAGE_SIZE }),
      listReplenishmentRecords({ arrival: 'IN_TRANSIT', page: 1, pageSize: 100 }),
    ]);
    orderDemandLists.value = (odRes as any)?.data?.list || [];
    odTotal.value = Number((odRes as any)?.data?.total ?? orderDemandLists.value.length);
    replenishmentRecords.value = (repRes as any)?.data?.list || [];
    repTotal.value = Number((repRes as any)?.data?.total ?? replenishmentRecords.value.length);
    inTransitReplenishmentRecords.value = (transitRes as any)?.data?.list || [];
  } catch (error) {
    console.error('加载采购记录失败', error);
  } finally {
    recordsLoading.value = false;
  }
};

const loadMoreUnifiedRecords = async () => {
  if (loadingMoreRecords.value || !hasMoreRecords.value) return;
  loadingMoreRecords.value = true;
  try {
    const tasks: Promise<void>[] = [];
    if (orderDemandLists.value.length < odTotal.value) {
      const nextPage = odPage.value + 1;
      tasks.push(
        getPurchaseLists({
          kind: 'ORDER_DEMAND',
          page: nextPage,
          pageSize: RECORDS_PAGE_SIZE,
        }).then((res: any) => {
          const rows = res?.data?.list || [];
          if (rows.length > 0) {
            const existing = new Set(orderDemandLists.value.map((i: any) => i.id));
            orderDemandLists.value = [
              ...orderDemandLists.value,
              ...rows.filter((i: any) => !existing.has(i.id)),
            ];
            odPage.value = nextPage;
          }
          odTotal.value = Number(res?.data?.total ?? orderDemandLists.value.length);
        }),
      );
    }
    if (replenishmentRecords.value.length < repTotal.value) {
      const nextPage = repPage.value + 1;
      tasks.push(
        listReplenishmentRecords({
          page: nextPage,
          pageSize: RECORDS_PAGE_SIZE,
        }).then((res: any) => {
          const rows = res?.data?.list || [];
          if (rows.length > 0) {
            const existing = new Set(replenishmentRecords.value.map((i: any) => i.id));
            replenishmentRecords.value = [
              ...replenishmentRecords.value,
              ...rows.filter((i: any) => !existing.has(i.id)),
            ];
            repPage.value = nextPage;
          }
          repTotal.value = Number(res?.data?.total ?? replenishmentRecords.value.length);
        }),
      );
    }
    await Promise.all(tasks);
  } catch (error) {
    console.error('加载更多采购记录失败', error);
  } finally {
    loadingMoreRecords.value = false;
  }
};

const loadPendingTastingPurchaseLists = async () => {
  try {
    const res = await getPurchaseLists({
      kind: 'ORDER_DEMAND',
      status: 'PENDING',
      page: 1,
      pageSize: 50,
    });
    const rows = (res as any)?.data?.list || [];
    pendingTastingPurchaseLists.value = rows.filter((l: any) =>
      Boolean(l?.sourceTastingPackPlanId || l?.isTastingPack),
    );
  } catch (error) {
    console.error('加载试吃装采购待办失败', error);
  }
};

const refreshAll = async () => {
  await Promise.all([
    loadSelectedDayData(),
    loadPendingTastingPurchaseLists(),
    loadStockupNeeds(),
    loadUnifiedRecords(),
    ...quickDateOptions.value
      .filter((opt) => opt.date !== selectedTargetDate.value)
      .map((opt) => loadDateSummary(opt.date)),
  ]);
};

// ==================== 核心业务交互 ====================

const ensureActiveOrderPurchaseList = async (): Promise<any> => {
  if (activeOrderList.value && activeOrderList.value.status === 'PENDING') {
    if (!activeOrderList.value.startedAt) {
      await startPurchase(activeOrderList.value.id);
      const refreshed: any = await getPurchaseListDetail(activeOrderList.value.id);
      activeOrderList.value = refreshed?.data || activeOrderList.value;
    }
    return activeOrderList.value;
  }

  const createdRes: any = await generatePurchaseList({
    startDate: selectedTargetDate.value,
  });
  const createdId = createdRes?.data?.id;
  if (!createdId) {
    throw new Error('自动创建当日采购单失败');
  }
  await startPurchase(createdId);
  const detailRes: any = await getPurchaseListDetail(createdId);
  activeOrderList.value = detailRes?.data || null;
  return activeOrderList.value;
};

const openManualSheet = (
  source: 'shortfall' | 'stockup',
  item: DisplayShortfallItem | DisplayStockupItem,
) => {
  manualSheet.source = source;
  if (source === 'shortfall') {
    const sf = item as DisplayShortfallItem;
    manualSheet.ingredientId = sf.ingredientId;
    manualSheet.ingredientName = sf.ingredientName;
    manualSheet.purchaseItemId = sf.purchaseItemId;
    manualSheet.procurementSkuId = sf.procurementSkuId;
    manualSheet.unitLabel = sf.baseUnitLabel;
    manualSheet.quantity = sf.shortageBaseQty > 0 ? String(fmtRawNumber(sf.shortageBaseQty)) : '';
    manualSheet.actualCost = '';
    manualSheet.channel = '盒马';
  } else {
    const su = item as DisplayStockupItem;
    manualSheet.ingredientId = su.id;
    manualSheet.ingredientName = su.name;
    manualSheet.purchaseItemId = undefined;
    manualSheet.procurementSkuId = undefined;
    manualSheet.unitLabel = su.unitLabel;
    manualSheet.quantity = su.shortageQty > 0 ? String(fmtRawNumber(su.shortageQty)) : '';
    manualSheet.actualCost = '';
    manualSheet.channel = '山姆';
  }
  manualSheet.visible = true;
};

const closeManualSheet = () => {
  if (savingManual.value) return;
  manualSheet.visible = false;
};

const submitManualRecord = async () => {
  const qty = Number(manualSheet.quantity);
  const cost = Number(manualSheet.actualCost);
  if (!Number.isFinite(qty) || qty <= 0) {
    uni.showToast({ title: '请填写大于 0 的数量', icon: 'none' });
    return;
  }
  if (!Number.isFinite(cost) || cost < 0 || manualSheet.actualCost.trim() === '') {
    uni.showToast({ title: '请填写实付金额', icon: 'none' });
    return;
  }

  savingManual.value = true;
  try {
    if (manualSheet.source === 'shortfall') {
      const list = await ensureActiveOrderPurchaseList();
      const matchedItem = (list?.items || []).find(
        (i: any) =>
          (manualSheet.purchaseItemId && i.id === manualSheet.purchaseItemId) ||
          i.ingredientId === manualSheet.ingredientId,
      );
      if (!matchedItem) {
        throw new Error('未找到对应的采购明细行');
      }
      await addPurchaseRecord(list.id, {
        purchaseItemId: matchedItem.id,
        procurementSkuId: matchedItem.procurementSkuId || manualSheet.procurementSkuId,
        purchaseChannel: manualSheet.channel,
        actualPackageCount: 1,
        actualPackageSize: qty,
        actualPackageUnit: manualSheet.unitLabel,
        actualCost: cost,
      });
      manualSheet.visible = false;
      uni.showToast({ title: '已录入采购记录', icon: 'success' });
      await Promise.all([loadSelectedDayData(), loadUnifiedRecords()]);
    } else {
      const res: any = await quickManualReplenishment({
        ingredientId: manualSheet.ingredientId,
        quantity: qty,
        actualCost: cost,
        channel: manualSheet.channel,
      });
      manualSheet.visible = false;
      const arrived = Boolean(res?.data?.arrived);
      uni.showToast({
        title: arrived
          ? '已入库，可在采购记录提交报销'
          : '已记在途，可在采购记录跟踪收货',
        icon: 'none',
        duration: 2400,
      });
      await Promise.all([loadStockupNeeds(), loadUnifiedRecords(), loadSelectedDayData()]);
    }
  } catch (error: any) {
    console.error('手动录入失败', error);
    uni.showToast({ title: error?.message || '保存失败，请重试', icon: 'none' });
  } finally {
    savingManual.value = false;
  }
};

const handleToggleNoPurchase = async (item: DisplayShortfallItem) => {
  try {
    const list = await ensureActiveOrderPurchaseList();
    const matchedItem = (list?.items || []).find(
      (i: any) =>
        (item.purchaseItemId && i.id === item.purchaseItemId) ||
        i.ingredientId === item.ingredientId,
    );
    if (!matchedItem) return;

    if (item.status === 'NO_PURCHASE') {
      await clearPurchaseItemNoPurchase(list.id, matchedItem.id);
      uni.showToast({ title: '已取消无需采购', icon: 'none' });
    } else {
      await markPurchaseItemNoPurchase(list.id, matchedItem.id, {
        reason: '实际无需采购',
      });
      uni.showToast({ title: '已标为无需采购', icon: 'none' });
    }
    await loadSelectedDayData();
  } catch (error: any) {
    uni.showToast({ title: error?.message || '操作失败', icon: 'none' });
  }
};

const handleDeleteRecord = async (recordId: string) => {
  if (!activeOrderList.value?.id) return;
  uni.showModal({
    title: '删除采购记录',
    content: '确认删除这条采购记录？删除后该原料会回到待采购状态。',
    success: async (res) => {
      if (!res.confirm) return;
      try {
        await deletePurchaseRecord(activeOrderList.value.id, recordId);
        uni.showToast({ title: '已删除', icon: 'none' });
        await Promise.all([loadSelectedDayData(), loadUnifiedRecords()]);
      } catch (error: any) {
        uni.showToast({ title: error?.message || '删除失败', icon: 'none' });
      }
    },
  });
};

const handleAppendOrders = async () => {
  if (!activeOrderList.value?.id || pendingAppendOrders.value.length === 0) return;
  appendingOrders.value = true;
  try {
    await addOrdersToList(activeOrderList.value.id, {
      orderIds: pendingAppendOrders.value.map((o) => o.orderId),
    });
    uni.showToast({ title: '已合并新增订单', icon: 'success' });
    await loadSelectedDayData();
  } catch (error: any) {
    uni.showToast({ title: error?.message || '合并失败', icon: 'none' });
  } finally {
    appendingOrders.value = false;
  }
};

const handleCompleteDayTap = () => {
  if (pendingShortfallCount.value > 0) {
    completeConfirmVisible.value = true;
    return;
  }
  void executeCompleteDay(false);
};

const executeCompleteDay = async (skipRemaining: boolean) => {
  completingDay.value = true;
  try {
    const list = await ensureActiveOrderPurchaseList();
    const hasHiddenPendingSupplement = coveredItems.value.some(
      (item) =>
        item.type === 'SUPPLEMENT' &&
        item.status === 'PENDING' &&
        item.shortageBaseQty > 0.001,
    );
    if (skipRemaining || hasHiddenPendingSupplement) {
      await batchMarkPurchaseItemsNoPurchase(list.id);
    }
    await completePurchase(list.id, {});
    completeConfirmVisible.value = false;
    completedListIdForDone.value = list.id;
    completedCostForDone.value = totalRecordedCost.value;
    completeDoneVisible.value = true;
    await Promise.all([loadSelectedDayData(), loadStockupNeeds(), loadUnifiedRecords()]);
  } catch (error: any) {
    console.error('确认采购到位失败', error);
    uni.showToast({ title: error?.message || '完成采购失败', icon: 'none' });
  } finally {
    completingDay.value = false;
  }
};

const handleConfirmArrival = (rec: UnifiedRecordItem) => {
  uni.showModal({
    title: '确认到货入库',
    content: `确认「${rec.title}」已签收？确认后将把采购数量写入库存账。`,
    success: async (res) => {
      if (!res.confirm) return;
      try {
        await confirmReplenishmentArrival(rec.id);
        uni.showToast({ title: '已确认到货并入库', icon: 'success' });
        await Promise.all([loadUnifiedRecords(), loadStockupNeeds(), loadSelectedDayData()]);
      } catch (error: any) {
        uni.showToast({ title: error?.message || '确认到货失败', icon: 'none' });
      }
    },
  });
};

const copyShortfallList = () => {
  const pending = shortfallItems.value.filter((i) => i.status === 'PENDING');
  const targets = pending.length > 0 ? pending : shortfallItems.value;
  if (targets.length === 0) {
    uni.showToast({ title: '暂无待买原料', icon: 'none' });
    return;
  }
  const lines = [
    `${selectedTargetDate.value} 生产采购待买清单（共 ${targets.length} 项）`,
    ...targets.map(
      (i) => `- ${i.ingredientName}：${fmtQty(i.shortageBaseQty)} ${i.baseUnitLabel}`,
    ),
  ];
  uni.setClipboardData({
    data: lines.join('\n'),
    success: () => {
      uni.showToast({ title: `已复制 ${targets.length} 项待买清单`, icon: 'success' });
    },
  });
};

// ==================== 导航与格式工具 ====================

const switchTab = (tab: 'todo' | 'records') => {
  activeTab.value = tab;
};

const goRecordsInTransit = () => {
  activeTab.value = 'records';
  recordFilter.value = 'IN_TRANSIT';
};

const selectTargetDate = (dateStr: string) => {
  if (selectedTargetDate.value === dateStr) return;
  selectedTargetDate.value = dateStr;
  coveredExpanded.value = false;
  void loadSelectedDayData();
};

const onTargetDateChange = (e: any) => {
  const nextDate = e?.detail?.value;
  if (!nextDate) return;
  selectedTargetDate.value = nextDate;
  coveredExpanded.value = false;
  void loadSelectedDayData();
};

const toggleItemRecords = (rowKey: string) => {
  expandedRecordKeys[rowKey] = !expandedRecordKeys[rowKey];
};

const openRecordDetail = (rec: UnifiedRecordItem) => {
  if (rec.source === 'REPLENISHMENT') {
    uni.navigateTo({ url: `/pages/staff-purchasing/replenishment/detail?id=${rec.id}` });
  } else {
    uni.navigateTo({ url: `/pages/staff-purchasing/detail?id=${rec.id}` });
  }
};

const goPurchaseListDetail = (id: string) => {
  uni.navigateTo({ url: `/pages/staff-purchasing/detail?id=${id}` });
};

const goSubmitReimbursement = (listId: string) => {
  completeDoneVisible.value = false;
  uni.navigateTo({
    url: `/pages/staff-purchasing/reimbursement/purchase?purchaseListId=${listId}`,
  });
};

const goProductionPage = () => {
  completeDoneVisible.value = false;
  uni.navigateTo({ url: '/pages/staff-production/index' });
};

const getDateChipState = (dateStr: string): DateChipSummary['state'] => {
  return dateSummaries.value[dateStr]?.state || 'EMPTY';
};

const getDateChipMeta = (dateStr: string): string => {
  const summary = dateSummaries.value[dateStr];
  if (!summary) return '加载中';
  if (summary.state === 'COMPLETED') return `${summary.orderCount}单 · 已完成`;
  if (summary.state === 'EMPTY' || summary.orderCount === 0) return '无订单';
  if (summary.pendingCount === 0) return `${summary.orderCount}单 · 库存够`;
  return `${summary.orderCount}单 · 待买${summary.pendingCount}`;
};

const statusPillLabel = (status: DisplayShortfallItem['status']): string => {
  if (status === 'RECORDED') return '已采购';
  if (status === 'NO_PURCHASE') return '无需采购';
  return '待采购';
};

const statusPillClass = (status: DisplayShortfallItem['status']): string => {
  if (status === 'RECORDED') return 'done';
  if (status === 'NO_PURCHASE') return 'muted';
  return 'pending';
};

const formatOrderStatus = (status?: string | null): string => {
  const map: Record<string, string> = {
    PAID: '待采购',
    PURCHASING: '采购中',
    IN_PRODUCTION: '制作中',
    FREEZING: '急冻中',
    SHIPPED: '已发货',
    COMPLETED: '已完成',
  };
  return map[String(status || '').toUpperCase()] || '待生产';
};

const formatShortOrderId = (id: string): string => {
  return id ? id.slice(-8).toUpperCase() : '-';
};

const fmtRawNumber = (n: number): number => {
  const v = Number(n || 0);
  if (!Number.isFinite(v)) return 0;
  return Math.abs(v - Math.round(v)) < 0.05 ? Math.round(v) : Math.round(v * 10) / 10;
};

const fmtQty = (n: number): string => {
  const v = fmtRawNumber(n);
  return v.toLocaleString('en-US');
};

const fmtRate = (n: number): string => {
  const v = Number(n || 1);
  return Number.isFinite(v) ? v.toFixed(2) : '1.00';
};

onLoad((options: any) => {
  if (options?.tab === 'records') {
    activeTab.value = 'records';
  }
  if (options?.filter === 'IN_TRANSIT') {
    recordFilter.value = 'IN_TRANSIT';
  }
});

onShow(() => {
  todayString.value = getLocalDateString(0);
  void refreshAll();
});

onReachBottom(() => {
  if (activeTab.value === 'records') {
    void loadMoreUnifiedRecords();
  }
});
</script>

<style scoped lang="scss">
@import '../../styles/staff-tokens.scss';

.purchasing-page {
  min-height: 100vh;
  background-color: $staff-bg;
  padding-bottom: 48rpx;

  &.has-bottom-bar {
    padding-bottom: calc(220rpx + env(safe-area-inset-bottom));
  }
}

.top-tab-wrap {
  padding: 20rpx $staff-gutter 16rpx;
  background-color: $staff-bg;
  border-bottom: 1rpx solid $staff-line;
}

.top-tab-bar {
  display: flex;
  gap: 12rpx;
  padding: 8rpx;
  border-radius: 20rpx;
  background-color: $staff-brand-soft;
}

.top-tab-item {
  flex: 1;
  height: 68rpx;
  border-radius: 14rpx;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 10rpx;
  color: $staff-ink-2;
  font-size: 28rpx;
  font-weight: 600;

  &.active {
    background-color: $staff-brand;
    color: $staff-cream;
  }
}

.top-tab-label {
  font-size: 28rpx;
  font-weight: 600;
}

.top-tab-badge {
  padding: 2rpx 12rpx;
  border-radius: 999rpx;
  font-size: 24rpx;
  font-weight: 600;
  background-color: rgba(243, 237, 221, 0.22);
  color: $staff-cream;

  &.alert {
    background-color: $staff-danger-soft;
    color: $staff-danger;
  }
}

.top-tab-item:not(.active) .top-tab-badge:not(.alert) {
  background-color: $staff-surface;
  color: $staff-brand;
}

.tab-content {
  padding: 20rpx $staff-gutter 0;
  display: flex;
  flex-direction: column;
  gap: 24rpx;
}

/* 日期条 */
.date-chip-scroll {
  width: 100%;
  white-space: nowrap;
}

.date-chip-group {
  display: inline-flex;
  gap: 14rpx;
}

.date-chip-picker {
  display: inline-flex;
}

.date-chip {
  width: 176rpx;
  padding: 16rpx 18rpx;
  border-radius: 18rpx;
  background-color: $staff-gold-soft;
  border: 2rpx solid #eadfc6;
  display: flex;
  flex-direction: column;
  gap: 8rpx;
  box-sizing: border-box;

  &.active {
    background-color: $staff-brand;
    border-color: $staff-brand;

    .chip-label,
    .chip-date,
    .chip-meta {
      color: $staff-cream;
    }
  }

  &.muted:not(.active) {
    background-color: $staff-surface;
    border-color: $staff-line;
  }
}

.more-date-chip {
  width: 148rpx;
  background-color: $staff-brand-soft;
  border-color: $staff-line-strong;
}

.date-chip-top {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
}

.chip-label {
  font-size: 26rpx;
  font-weight: 700;
  color: $staff-ink;
}

.chip-date {
  font-size: 24rpx;
  color: $staff-ink-2;
}

.chip-meta {
  font-size: 24rpx;
  color: $staff-ink-2;
  @include staff-ellipsis;
}

/* 关联订单一行入口 */
.orders-entry-card {
  @include staff-card;
  padding: 22rpx 26rpx;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16rpx;
}

.orders-entry-left {
  display: flex;
  flex-direction: column;
  gap: 4rpx;
  min-width: 0;
  flex: 1;
}

.orders-entry-title {
  font-size: 28rpx;
  font-weight: 700;
  color: $staff-brand;
}

.orders-entry-sub {
  font-size: 24rpx;
  color: $staff-ink-2;
  @include staff-ellipsis;
}

.orders-entry-link {
  font-size: 26rpx;
  font-weight: 600;
  color: $staff-brand;
  flex-shrink: 0;
}

/* 同日新增订单提示 */
.append-orders-card {
  padding: 22rpx 24rpx;
  border-radius: $staff-radius-card;
  background-color: $staff-brand-soft;
  border: 1rpx solid $staff-line-strong;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16rpx;
}

.append-orders-copy {
  display: flex;
  flex-direction: column;
  gap: 4rpx;
  flex: 1;
}

.append-orders-title {
  font-size: 26rpx;
  font-weight: 700;
  color: $staff-brand;
}

.append-orders-sub {
  font-size: 24rpx;
  color: $staff-ink-2;
}

.append-orders-btn {
  margin: 0;
  padding: 0 24rpx;
  height: 60rpx;
  line-height: 60rpx;
  border-radius: $staff-radius-pill;
  background-color: $staff-brand;
  color: $staff-cream;
  font-size: 24rpx;
  font-weight: 600;
  flex-shrink: 0;
}

/* 待收货提醒黄条 */
.transit-banner {
  padding: 22rpx 26rpx;
  border-radius: $staff-radius-card;
  background-color: #fff8e6;
  border: 1rpx solid #f0dca8;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16rpx;
}

.transit-banner-copy {
  display: flex;
  flex-direction: column;
  gap: 6rpx;
  flex: 1;
}

.transit-banner-top {
  display: flex;
  align-items: center;
  gap: 12rpx;
  flex-wrap: wrap;
}

.transit-banner-title {
  font-size: 26rpx;
  font-weight: 700;
  color: $staff-gold-ink;
}

.transit-banner-sub {
  font-size: 24rpx;
  color: $staff-gold-ink;
}

.transit-banner-arrow {
  font-size: 36rpx;
  color: $staff-gold-ink;
}

.transit-overdue-tag {
  padding: 2rpx 12rpx;
  border-radius: 999rpx;
  background-color: $staff-danger-soft;
  color: $staff-danger;
  font-size: 24rpx;
  font-weight: 600;
}

.tasting-todo-section {
  display: flex;
  flex-direction: column;
  gap: 12rpx;
}

.tasting-todo-title {
  color: #7a5c28;
}

.tasting-todo-tag {
  padding: 2rpx 12rpx;
  border-radius: 999rpx;
  background-color: #f6efe0;
  color: #7a5c28;
  font-size: 22rpx;
  font-weight: 600;
}

.tasting-todo-card {
  @include staff-card;
  background: #fdf9ef;
  border: 1rpx solid #e5d2a6;
  padding: 22rpx 26rpx;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16rpx;
}

.tasting-todo-copy {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 8rpx;
}

.tasting-todo-top {
  display: flex;
  align-items: center;
  gap: 12rpx;
  flex-wrap: wrap;
}

.tasting-todo-badge {
  padding: 2rpx 12rpx;
  border-radius: 8rpx;
  background-color: #f6efe0;
  color: #7a5c28;
  font-size: 22rpx;
  font-weight: 700;
}

.tasting-todo-name {
  font-size: 26rpx;
  font-weight: 700;
  color: #4f3b19;
}

.tasting-todo-sub {
  font-size: 24rpx;
  color: #7a5c28;
  line-height: 1.4;
}

.tasting-todo-arrow {
  font-size: 36rpx;
  color: #7a5c28;
}

/* 通用分区头 */
.section-block {
  display: flex;
  flex-direction: column;
  gap: 16rpx;
}

.section-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16rpx;
  padding: 0 4rpx;
}

.section-title-wrap {
  display: flex;
  align-items: center;
  gap: 12rpx;
}

.section-title {
  font-size: 28rpx;
  font-weight: 700;
  color: $staff-ink;
}

.section-done-tag {
  font-size: 24rpx;
  font-weight: 600;
  color: $staff-brand;
}

.section-action-link {
  font-size: 26rpx;
  font-weight: 600;
  color: $staff-brand;
}

.section-sub-hint {
  font-size: 24rpx;
  color: $staff-ink-2;
}

.state-card {
  @include staff-card;
  padding: 36rpx 28rpx;
  text-align: center;
  display: flex;
  flex-direction: column;
  gap: 10rpx;
}

.state-title {
  font-size: 28rpx;
  font-weight: 600;
  color: $staff-brand;
}

.state-sub {
  font-size: 24rpx;
  color: $staff-ink-2;
  line-height: 1.5;
}

.card-list {
  display: flex;
  flex-direction: column;
  gap: 16rpx;
}

/* 待买卡片 */
.purchase-card {
  @include staff-card;
  padding: 24rpx 26rpx;
  display: flex;
  flex-direction: column;
  gap: 18rpx;

  &.muted {
    opacity: 0.72;
  }
}

.card-top-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16rpx;
}

.card-name-wrap {
  display: flex;
  align-items: center;
  gap: 12rpx;
  min-width: 0;
  flex: 1;
}

.card-name {
  font-size: 30rpx;
  font-weight: 700;
  color: $staff-ink;
  @include staff-ellipsis;
}

.card-main-qty {
  font-size: 30rpx;
  font-weight: 700;
  color: $staff-brand;
  flex-shrink: 0;
}

.status-pill {
  padding: 4rpx 14rpx;
  border-radius: 999rpx;
  font-size: 24rpx;
  font-weight: 600;
  flex-shrink: 0;

  &.pending,
  &.transit,
  &.stockup,
  &.warn {
    background-color: #fff8e6;
    color: $staff-gold-ink;
  }

  &.done {
    background-color: $staff-brand-soft;
    color: $staff-brand;
  }

  &.muted {
    background-color: #f1f2ec;
    color: $staff-ink-2;
  }
}

/* 四列数据条：净用量 · 生产损耗率 · 实耗率 · 当前库存 */
.metrics-grid {
  display: flex;
  padding: 16rpx 18rpx;
  border-radius: 14rpx;
  background-color: #f7f9f4;
  gap: 8rpx;
}

.stockup-metrics-grid {
  display: flex;
  padding: 16rpx 18rpx;
  border-radius: 14rpx;
  background-color: #faf8f1;
  gap: 12rpx;
}

.metric-cell {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 6rpx;
  min-width: 0;

  &.align-right {
    align-items: flex-end;
    text-align: right;
  }
}

.metric-label {
  font-size: 24rpx;
  color: $staff-ink-2;
}

.metric-value {
  font-size: 26rpx;
  font-weight: 600;
  color: $staff-ink;

  &.highlight {
    color: $staff-brand;
  }
}

.card-action-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16rpx;

  &.end-only {
    justify-content: flex-end;
  }
}

.card-action-left {
  flex: 1;
  min-width: 0;
}

.record-toggle-link {
  font-size: 24rpx;
  font-weight: 600;
  color: $staff-brand;
}

.record-empty-hint {
  font-size: 24rpx;
  color: $staff-ink-2;
}

.card-action-right {
  display: flex;
  align-items: center;
  gap: 16rpx;
  flex-shrink: 0;
}

.text-action-btn {
  font-size: 26rpx;
  color: $staff-ink-2;
  padding: 8rpx 6rpx;
}

.soft-chip-btn {
  padding: 10rpx 24rpx;
  border-radius: 999rpx;
  background-color: $staff-brand-soft;
  color: $staff-brand;
  font-size: 26rpx;
  font-weight: 600;
}

.ghost-chip-btn {
  padding: 10rpx 22rpx;
  border-radius: 999rpx;
  border: 1rpx solid $staff-line-strong;
  background-color: $staff-surface;
  color: $staff-ink-2;
  font-size: 24rpx;
  font-weight: 600;
}

.record-sublist {
  padding-top: 14rpx;
  border-top: 1rpx solid $staff-line;
  display: flex;
  flex-direction: column;
  gap: 10rpx;
}

.record-subrow {
  padding: 12rpx 18rpx;
  border-radius: 12rpx;
  background-color: $staff-bg;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12rpx;
}

.record-subtext {
  font-size: 24rpx;
  color: $staff-ink;
}

.record-del-btn {
  font-size: 24rpx;
  color: $staff-danger;
  font-weight: 600;
}

/* 库存已覆盖（折叠块） */
.covered-card {
  @include staff-card;
  overflow: hidden;
}

.covered-head {
  padding: 24rpx 26rpx;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16rpx;
}

.covered-title {
  font-size: 26rpx;
  font-weight: 600;
  color: $staff-brand;
}

.covered-toggle {
  font-size: 24rpx;
  color: $staff-ink-2;
}

.covered-list {
  padding: 0 24rpx 24rpx;
  border-top: 1rpx solid $staff-line;
  display: flex;
  flex-direction: column;
  gap: 14rpx;
  padding-top: 16rpx;
}

.covered-row-card {
  padding: 18rpx 20rpx;
  border-radius: 14rpx;
  background-color: #f7f9f4;
  display: flex;
  flex-direction: column;
  gap: 12rpx;
}

.covered-row-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.covered-row-name {
  font-size: 28rpx;
  font-weight: 700;
  color: $staff-ink;
}

.metrics-grid.compact {
  padding: 10rpx 0 0;
  background-color: transparent;
  border-top: 1rpx solid $staff-line;
}

/* Tab 2：采购记录 */
.record-filter-scroll {
  width: 100%;
  white-space: nowrap;
}

.record-filter-group {
  display: inline-flex;
  gap: 12rpx;
}

.record-filter-chip {
  padding: 12rpx 26rpx;
  border-radius: 999rpx;
  border: 1rpx solid $staff-line-strong;
  background-color: $staff-surface;
  color: $staff-ink-2;
  font-size: 26rpx;
  font-weight: 500;

  &.active {
    background-color: $staff-brand;
    border-color: $staff-brand;
    color: $staff-cream;
    font-weight: 600;
  }
}

.record-card {
  @include staff-card;
  padding: 26rpx;
  display: flex;
  flex-direction: column;
  gap: 14rpx;

  &.overdue {
    border-color: #e8b4ad;
    background-color: #fffbfa;
  }
}

.record-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16rpx;
}

.record-title-wrap {
  display: flex;
  align-items: center;
  gap: 12rpx;
  min-width: 0;
  flex: 1;
}

.record-kind-tag {
  padding: 4rpx 14rpx;
  border-radius: 8rpx;
  font-size: 24rpx;
  font-weight: 700;
  flex-shrink: 0;

  &.instant {
    background-color: $staff-brand;
    color: $staff-cream;
  }

  &.express,
  &.tasting {
    background-color: $staff-gold-soft;
    color: $staff-gold-ink;
  }
}

.record-title {
  font-size: 28rpx;
  font-weight: 700;
  color: $staff-ink;
  @include staff-ellipsis;
}

.record-date {
  font-size: 24rpx;
  color: $staff-ink-2;
  flex-shrink: 0;
}

.record-badges {
  display: flex;
  align-items: center;
  gap: 10rpx;
  flex-wrap: wrap;
}

.record-expect-text {
  font-size: 24rpx;
  color: $staff-ink-2;
}

.record-summary {
  font-size: 26rpx;
  color: $staff-ink-2;
  @include staff-ellipsis;
}

.record-bottom {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding-top: 14rpx;
  border-top: 1rpx solid $staff-line;
}

.record-amount {
  font-size: 30rpx;
  font-weight: 700;
  color: $staff-ink;
}

.record-bottom-actions {
  display: flex;
  align-items: center;
  gap: 12rpx;
}

.primary-mini-btn {
  padding: 10rpx 24rpx;
  border-radius: 999rpx;
  background-color: $staff-brand;
  color: $staff-cream;
  font-size: 24rpx;
  font-weight: 600;
}

.outline-mini-btn {
  padding: 10rpx 24rpx;
  border-radius: 999rpx;
  border: 1rpx solid $staff-brand;
  background-color: $staff-surface;
  color: $staff-brand;
  font-size: 24rpx;
  font-weight: 600;
}

.record-detail-link {
  font-size: 24rpx;
  color: $staff-ink-2;
}

.load-more-bar {
  padding: 24rpx 0 12rpx;
  text-align: center;

  &.muted .load-more-text {
    color: $staff-ink-2;
    font-weight: 400;
  }
}

.load-more-text {
  font-size: 24rpx;
  font-weight: 600;
  color: $staff-brand;
}

/* 吸底操作栏 */
.bottom-bar {
  @include staff-bottom-bar;
  border-top: 1rpx solid $staff-line-strong;
  display: flex;
  flex-direction: column;
  gap: 14rpx;
  z-index: 30;
}

.bottom-progress-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.bottom-progress-text {
  font-size: 24rpx;
  color: $staff-ink-2;
}

.bottom-spent-text {
  font-size: 24rpx;
  font-weight: 600;
  color: $staff-ink;
}

.bottom-progress-track {
  height: 10rpx;
  border-radius: 999rpx;
  background-color: $staff-line;
  overflow: hidden;
}

.bottom-progress-fill {
  height: 100%;
  background-color: $staff-brand;
}

.bottom-dual-actions {
  display: flex;
  gap: 16rpx;
}

.bottom-btn {
  flex: 1;
  width: 100%;
  height: 84rpx;
  line-height: 84rpx;
  border-radius: 999rpx;
  font-size: 28rpx;
  font-weight: 700;
  margin: 0;
  padding: 0 24rpx;

  &.primary {
    background-color: $staff-brand;
    color: $staff-cream;
  }

  &.secondary {
    background-color: $staff-surface;
    color: $staff-brand;
    border: 2rpx solid $staff-brand;
  }

  &.warn {
    background-color: $staff-gold-soft;
    color: $staff-gold-ink;
    border: 2rpx solid #e3d2ab;
  }
}

/* 半屏抽屉 */
.sheet-mask {
  position: fixed;
  inset: 0;
  background-color: rgba(23, 48, 38, 0.45);
  display: flex;
  align-items: flex-end;
  z-index: 60;
}

.sheet-panel {
  width: 100%;
  background-color: $staff-bg;
  border-top-left-radius: 32rpx;
  border-top-right-radius: 32rpx;
  padding: 32rpx $staff-gutter calc(32rpx + env(safe-area-inset-bottom));
  display: flex;
  flex-direction: column;
  gap: 24rpx;
  max-height: 80vh;
  box-sizing: border-box;
}

.sheet-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16rpx;
}

.sheet-head-copy {
  display: flex;
  flex-direction: column;
  gap: 6rpx;
  flex: 1;
}

.sheet-title {
  font-size: 30rpx;
  font-weight: 700;
  color: $staff-ink;
}

.sheet-sub {
  font-size: 24rpx;
  color: $staff-ink-2;
  line-height: 1.5;
}

.sheet-close {
  font-size: 26rpx;
  color: $staff-ink-2;
  padding: 4rpx 8rpx;
  flex-shrink: 0;
}

.sheet-scroll {
  max-height: 55vh;
}

.orders-drawer-list {
  display: flex;
  flex-direction: column;
  gap: 14rpx;
}

.order-drawer-card {
  @include staff-card;
  padding: 22rpx 24rpx;
  display: flex;
  flex-direction: column;
  gap: 10rpx;
}

.order-drawer-top,
.order-drawer-bottom {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12rpx;
}

.order-drawer-no {
  font-size: 26rpx;
  font-weight: 700;
  color: $staff-ink;
}

.order-drawer-info {
  font-size: 24rpx;
  color: $staff-ink-2;
  flex: 1;
}

.order-drawer-weight {
  font-size: 26rpx;
  font-weight: 600;
  color: $staff-ink;
  flex-shrink: 0;
}

/* 手动录入表单 */
.manual-form {
  display: flex;
  flex-direction: column;
  gap: 22rpx;
}

.manual-input-grid {
  display: flex;
  gap: 16rpx;
}

.manual-field {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 8rpx;
}

.manual-label {
  font-size: 24rpx;
  font-weight: 600;
  color: $staff-ink-2;
}

.manual-input {
  height: 80rpx;
  padding: 0 20rpx;
  border-radius: 14rpx;
  background-color: $staff-surface;
  border: 1rpx solid $staff-line-strong;
  font-size: 30rpx;
  font-weight: 700;
  color: $staff-ink;
}

.manual-channel-section {
  display: flex;
  flex-direction: column;
  gap: 12rpx;
}

.channel-chip-group {
  display: flex;
  flex-wrap: wrap;
  gap: 12rpx;
}

.channel-chip {
  padding: 12rpx 24rpx;
  border-radius: 999rpx;
  border: 1rpx solid $staff-line-strong;
  background-color: $staff-surface;
  color: $staff-ink-2;
  font-size: 26rpx;
  font-weight: 500;

  &.active {
    background-color: $staff-brand;
    border-color: $staff-brand;
    color: $staff-cream;
    font-weight: 600;
  }
}

.channel-flow-note {
  padding: 18rpx 22rpx;
  border-radius: 14rpx;
  font-size: 24rpx;
  line-height: 1.5;

  &.instant {
    background-color: $staff-brand-soft;
    color: $staff-brand;
  }

  &.express {
    background-color: #fff8e6;
    color: $staff-gold-ink;
  }
}
</style>
