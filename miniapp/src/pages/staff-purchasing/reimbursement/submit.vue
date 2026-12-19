<template>
  <view class="submit-reimbursement-page">
    <text v-if="stepSubtitle && !isOfflineMode" class="step-hint">{{ stepSubtitle }}</text>

    <view v-if="!isOfflineMode" class="step-indicator">
      <view
        v-for="step in visibleSteps"
        :key="step.value"
        class="step-dot"
        :class="{ active: step.value === currentStep, done: isStepDone(step.value) }"
      >
        <text class="dot-index">{{ step.index }}</text>
        <text class="dot-label">{{ step.label }}</text>
      </view>
    </view>

    <view v-if="currentStep === 'TYPE' && !isOfflineMode" class="section">
      <text class="section-title">选择报销类型</text>
      <view class="type-options">
        <!-- 置顶主推：线下现买报销（一页搞定，后台/老板审核同步入库） -->
        <view class="type-option offline-featured" @tap="enterOfflineMode">
          <view class="type-copy">
            <view class="offline-title-row">
              <text class="type-title offline-title">线下现买报销</text>
              <text class="offline-badge">菜场 / 摊贩推荐</text>
            </view>
            <text class="type-desc">
              农贸市场、楼下菜店等现场采买，一页填重量和实付金额、传付款截图直接报销，不用再去填补货和点到货。
            </text>
          </view>
          <text class="type-check offline-go">去填写 ›</text>
        </view>
        <view
          v-for="option in reimbursementFlowTypeOptions"
          :key="option.value"
          class="type-option"
          :class="{ selected: flowType === option.value }"
          @tap="selectFlowType(option.value)"
        >
          <view class="type-copy">
            <text class="type-title">{{ option.label }}</text>
            <text class="type-desc">{{ option.description }}</text>
          </view>
          <text class="type-check">{{
            option.value === 'PURCHASE' && completedPurchaseLists.length > 0
              ? `待报${completedPurchaseLists.length}笔 ›`
              : flowType === option.value
                ? '已选'
                : '选择'
          }}</text>
        </view>
      </view>
      <view class="notice-strip">
        <text>农贸市场现买直接走「线下现买报销」；山姆、盒马、淘宝订单或日采清单走「采购报销」；工具、杂物走「经营费用报销」。</text>
      </view>
    </view>

    <!-- ========== 线下现买一站式报销（极简一页式，支持修改重提 & 草稿防丢） ========== -->
    <view v-if="isOfflineMode && currentStep !== 'SUCCESS'" class="offline-page">
      <view v-if="!resubmitId" class="offline-draft-bar">
        <text class="offline-draft-text">
          {{ offlineHasDraftContent ? '已自动暂存草稿，切微信付款不丢数据' : '一页填完直接提交，老板审核时同步入库' }}
        </text>
        <text v-if="offlineHasDraftContent" class="offline-draft-clear" @tap="clearOfflineDraft">清空</text>
      </view>

      <view class="offline-card">
        <view class="offline-row" @tap="openOfflineChannelPicker">
          <text class="offline-label">在哪买的</text>
          <view class="offline-val">
            <text class="offline-tag">{{ offlineChannelLabel }}</text>
            <text class="offline-chev">›</text>
          </view>
        </view>
        <picker mode="date" :value="offlineDate" :end="offlineToday" @change="onOfflineDateChange">
          <view class="offline-row">
            <text class="offline-label">哪天买的</text>
            <view class="offline-val">
              <text class="offline-val-text">{{ offlineDateLabel }}</text>
              <text class="offline-chev">›</text>
            </view>
          </view>
        </picker>
      </view>

      <view class="offline-card">
        <view class="offline-card-head">
          <text class="offline-card-title">买了什么</text>
          <text class="offline-card-total">合计 ¥{{ offlineTotalText }}</text>
        </view>

        <view v-if="offlineItems.length === 0" class="offline-empty">
          <text class="offline-empty-title">还没有商品</text>
          <text class="offline-empty-desc">支持按克/斤/公斤填散称食材，也支持顺手混买瓶装油、盒装蛋等包装商品</text>
        </view>

        <view v-else class="offline-items">
          <view
            v-for="(item, idx) in offlineItems"
            :key="item.localId"
            class="offline-item"
            @tap="openOfflineItemSheet(idx)"
          >
            <view class="offline-item-main">
              <view class="offline-item-title-row">
                <text class="offline-item-name">{{ item.ingredientName }}</text>
                <text class="offline-item-chip">{{ item.isWeight ? '散称' : '包装' }}</text>
              </view>
              <text class="offline-item-meta">{{ formatOfflineItemMeta(item) }}</text>
            </view>
            <view class="offline-item-right">
              <text class="offline-item-cost">¥{{ Number(item.actualCost || 0).toFixed(2) }}</text>
              <text class="offline-item-edit">修改 ›</text>
            </view>
          </view>
        </view>

        <button class="offline-add-btn" @tap="openOfflineItemSheet(-1)">
          ＋ {{ offlineItems.length === 0 ? '添第一项商品' : '再添一项（支持散称 / 瓶装油）' }}
        </button>
        <text class="offline-tip">
          每项按实际花的钱填写；摊主整单抹零时，直接从金额大的一项里减掉，让合计等于付款截图金额即可。
        </text>
      </view>

      <view class="offline-card">
        <view class="offline-card-head">
          <text class="offline-card-title">上传付款截图 *</text>
          <text class="offline-card-sub">{{ offlineReceipts.length }}/10 张</text>
        </view>
        <view class="photo-grid">
          <view
            v-for="(photo, index) in offlineReceipts"
            :key="`off-${photo.url}-${index}`"
            class="photo-item"
          >
            <image :src="photo.url" mode="aspectFill" @tap="previewOfflinePhoto(index)" />
            <view class="delete-photo" @tap.stop="removeOfflinePhoto(index)">
              <text>删除</text>
            </view>
          </view>
          <view v-if="offlineReceipts.length < 10" class="upload-tile" @tap="uploadOfflinePhoto">
            <text class="upload-plus">+</text>
            <text>传付款图</text>
          </view>
        </view>
      </view>

      <view class="offline-card offline-note-row">
        <text class="offline-label">采购备注</text>
        <input
          v-model="offlineNotes"
          class="offline-note-input"
          placeholder="选填，如：肉摊+菜摊合并报销"
          maxlength="200"
        />
      </view>

      <view class="offline-footer">
        <button
          class="offline-submit-btn"
          :disabled="!offlineCanSubmit || submitting"
          :loading="submitting"
          @tap="submitOffline"
        >
          {{ resubmitId ? `重新提交 · ¥${offlineTotalText}` : `提交报销 · 合计 ¥${offlineTotalText}` }}
        </button>
        <text class="offline-footer-hint">提交后由老板在小程序或电脑后台审核并同步入库</text>
      </view>
    </view>

    <!-- 线下渠道选择抽屉 -->
    <view v-if="offlineChannelPicking" class="off-sheet-mask" @tap="offlineChannelPicking = false">
      <view class="off-sheet" @tap.stop>
        <text class="off-sheet-title">在哪买的？</text>
        <scroll-view scroll-y class="off-picker-list">
          <view
            v-for="ch in offlineChannelOptions"
            :key="ch.code"
            class="off-picker-row"
            @tap="selectOfflineChannel(ch)"
          >
            <text class="off-picker-name">{{ ch.label }}</text>
            <text v-if="offlineChannelCode === ch.code" class="off-picker-cur">当前</text>
          </view>
        </scroll-view>
      </view>
    </view>

    <!-- 添一项 / 修改商品抽屉（支持散称 g/斤/kg + 包装商品混买 + 填总价/单价切换） -->
    <view v-if="offlineSheetVisible" class="off-sheet-mask" @tap="offlineSheetVisible = false">
      <scroll-view scroll-y class="off-sheet off-sheet-tall" @tap.stop>
        <view class="off-sheet-head">
          <view>
            <text class="off-sheet-title">{{ offlineEditingIndex >= 0 ? '修改商品' : '添一项商品' }}</text>
            <text class="off-sheet-sub">
              {{ offlineDraftIsWeight ? '已自动匹配散称，支持克/斤/公斤' : '包装商品，按件数与实付金额录入' }}
            </text>
          </view>
          <text v-if="offlineEditingIndex >= 0" class="off-sheet-del" @tap="deleteOfflineEditingItem">删除这项</text>
        </view>

        <input
          v-model="offlineIngSearch"
          class="off-search-input"
          placeholder="搜索食材或油/蛋（如：牛心、豆腐、玉米油）"
        />

        <view v-if="offlineCatalogLoading" class="off-loading">正在加载原料...</view>
        <scroll-view v-else scroll-x class="off-ing-chips" :show-scrollbar="false">
          <view
            v-for="ing in filteredOfflineIngredients"
            :key="ing.id"
            class="off-ing-chip"
            :class="{ active: offlineDraftItem.ingredientId === ing.id }"
            @tap="pickOfflineIngredient(ing)"
          >
            <text>{{ ing.name }}</text>
          </view>
        </scroll-view>

        <!-- 若该原料有多个可选包装商品且不是散称模式 -->
        <view v-if="offlineDraftItem.ingredientId && offlineDraftSkus.length > 0 && !offlineDraftIsWeight" class="off-box">
          <text class="off-box-label">选择包装商品</text>
          <view class="off-sku-list">
            <view
              v-for="sku in offlineDraftSkus"
              :key="sku.id"
              class="off-sku-chip"
              :class="{ active: offlineDraftItem.procurementSkuId === sku.id }"
              @tap="pickOfflineSku(sku)"
            >
              <text>{{ sku.name }}<text v-if="sku.purchaseUnit"> · {{ sku.purchaseUnit }}</text></text>
            </view>
          </view>
        </view>

        <!-- 切换：按重量散称 / 选包装商品（按克食材同时有包装商品时可切换） -->
        <view
          v-if="offlineDraftCanSwitchMode"
          class="off-mode-switch"
          @tap="toggleOfflineDraftMode"
        >
          <text>
            {{ offlineDraftIsWeight ? '买的是瓶装/盒装？切到选包装商品 ⇄' : '买的是称重散装？切回按克/斤填 ⇄' }}
          </text>
        </view>

        <view class="off-box">
          <view class="off-box-head">
            <text class="off-box-label">{{ offlineDraftIsWeight ? '买了多重' : '买了多少' }}</text>
            <view v-if="offlineDraftIsWeight" class="off-unit-tabs">
              <view
                v-for="u in offlineWeightUnits"
                :key="u.value"
                class="off-unit-tab"
                :class="{ active: offlineDraftItem.unit === u.value }"
                @tap="switchOfflineDraftUnit(u.value)"
              >
                <text>{{ u.label }}</text>
              </view>
            </view>
            <text v-else class="off-unit-fixed">按{{ offlineDraftItem.unit || '件' }}计</text>
          </view>
          <view class="off-input-row">
            <input
              v-model="offlineDraftItem.quantityText"
              type="digit"
              class="off-big-input"
              placeholder="输入实际数量/重量"
            />
            <text class="off-input-unit">{{ offlineDraftItem.unit === 'g' ? '克' : offlineDraftItem.unit }}</text>
          </view>
        </view>

        <view class="off-box">
          <view class="off-box-head">
            <text class="off-box-label">
              {{ offlineDraftItem.priceMode === 'total' ? '这项实付多少钱' : `单价（元/${offlineDraftItem.unit}）` }}
            </text>
            <text class="off-link" @tap="toggleOfflinePriceMode">
              {{ offlineDraftItem.priceMode === 'total' ? '改按单价填 ⇄' : '改填实付总价 ⇄' }}
            </text>
          </view>
          <view class="off-input-row">
            <text class="off-currency">¥</text>
            <input
              v-model="offlineDraftItem.priceText"
              type="digit"
              class="off-big-input amount"
              placeholder="输入金额"
            />
          </view>
        </view>

        <view v-if="offlineDraftPreview" class="off-preview">
          <text>{{ offlineDraftPreview.left }}</text>
          <text>{{ offlineDraftPreview.right }}</text>
        </view>

        <view class="off-sheet-actions">
          <button class="ghost-btn" @tap="offlineSheetVisible = false">取消</button>
          <button class="primary-btn" @tap="confirmOfflineItem">
            {{ offlineEditingIndex >= 0 ? '保存修改' : '确认添加' }}
          </button>
        </view>
      </scroll-view>
    </view>

    <view v-if="currentStep === 'PURCHASE_DETAILS'" class="section">
      <view class="section-head">
        <text class="section-title">采购报销</text>
        <text class="section-total">已选 ¥{{ purchaseListsTotalText }}</text>
      </view>

      <view class="filter-tabs">
        <view
          v-for="filter in purchaseListFilters"
          :key="filter.value"
          class="filter-tab"
          :class="{ active: activePurchaseFilter === filter.value }"
          @tap="activePurchaseFilter = filter.value"
        >
          <text>{{ filter.label }}</text>
        </view>
      </view>

      <view v-if="filteredPurchaseLists.length === 0" class="empty-state">
        <text class="empty-title">暂无可报销的采购记录</text>
        <text class="empty-desc">补货记录保存后就会出现在这里；包材采购也走「补货」记一笔。</text>
      </view>

      <view v-else class="purchase-list">
        <view
          v-for="list in filteredPurchaseLists"
          :key="list.id"
          class="purchase-item"
          :class="{ selected: selectedListIds.includes(list.id) }"
          @tap="togglePurchaseList(list.id)"
        >
          <view class="purchase-main">
            <view class="purchase-title-row">
              <text class="purchase-kind">{{ getPurchaseListKindLabel(list) }}</text>
              <text class="purchase-date">{{ formatDate(list.orderPlacedAt || list.targetDate) }}</text>
            </view>
            <text v-if="list.kind === 'STOCK_REPLENISHMENT'" class="purchase-order">
              {{ list.channel || '渠道未填' }}<text v-if="list.orderNo"> · #{{ list.orderNo }}</text>
            </text>
            <text class="purchase-summary">{{ getPurchaseListSummary(list) }}</text>
            <text v-if="list.kind === 'STOCK_REPLENISHMENT'" class="purchase-meta">
              {{ list.itemCount || getPurchaseItems(list).length || 0 }} 项 · 实付 ¥{{ Number(list.paidAmount || 0).toFixed(2) }} · 本次报销 ¥{{ getPurchaseListAmount(list).toFixed(2) }}
            </text>
            <text v-else class="purchase-meta">{{ list.itemCount || getPurchaseItems(list).length || 0 }} 项 · ¥{{ getPurchaseListAmount(list).toFixed(2) }}</text>
          </view>
          <text class="select-state">{{ selectedListIds.includes(list.id) ? '已选' : '选择' }}</text>
        </view>
      </view>

      <view v-if="selectedOnlyReplenishment" class="notice-strip">
        <text>补货记录的费用已经包含在订单实付里，不用再填运费和包装费。</text>
      </view>

      <view v-else class="fee-grid">
        <view class="field">
          <text class="field-label">采购相关运费</text>
          <view class="money-input">
            <text>¥</text>
            <input
              v-model="platformShippingFee"
              type="digit"
              placeholder="0.00"
              @input="shippingTouched = true"
            />
          </view>
        </view>
        <view class="field">
          <text class="field-label">采购相关打包费</text>
          <view class="money-input">
            <text>¥</text>
            <input
              v-model="platformPackagingFee"
              type="digit"
              placeholder="0.00"
              @input="packagingTouched = true"
            />
          </view>
        </view>
      </view>

      <view v-if="!hasPackagingLists" class="notice-strip">
        <text>包材采购也走「补货」记一笔，保存后就能在这里报销。</text>
      </view>
      <view class="notice-strip shortcut-strip" @tap="goToReplenishmentImport">
        <text>网购订单还没录进系统？点这里去 AI 识图补录 ›</text>
      </view>

      <view v-if="voucherEffective !== null" class="voucher-card">
        <view class="voucher-row">
          <text>凭证金额</text>
          <view class="voucher-input">
            <text>¥</text>
            <input
              v-model="voucherInput"
              type="digit"
              placeholder="0.00"
              @input="voucherTouched = true"
            />
          </view>
        </view>
        <view class="voucher-row"><text>报销金额</text><text>¥{{ totalAmount.toFixed(2) }}</text></view>
        <view class="voucher-row"><text>差额</text><text class="warn">¥{{ differenceAmount.toFixed(2) }}</text></view>
        <text v-if="personalAmount > 0" class="voucher-note">
          差额含个人采购 ¥{{ personalAmount.toFixed(2) }}，不会进报销。
        </text>
      </view>
    </view>

    <view v-if="currentStep === 'OPERATING_DETAILS'" class="section">
      <view class="section-head">
        <text class="section-title">经营费用报销</text>
        <text class="section-total">合计 ¥{{ operatingTotalText }}</text>
      </view>

      <view class="notice-strip">
        <text>水电、房租、工资、社保、税费请到『财务 → 固定费用』里设，不在这里报。</text>
      </view>

      <view class="category-row">
        <view
          v-for="option in customFeeCategoryOptions"
          :key="option.value"
          class="category-chip"
          @tap="selectCustomFeeCategory(0, option.value)"
        >
          <text>{{ option.label }}</text>
        </view>
      </view>

      <view class="expense-list">
        <view
          v-for="(fee, index) in customFees"
          :key="index"
          class="expense-item"
        >
          <view class="expense-head">
            <text class="expense-title">{{ index === 0 ? '费用 1' : `费用 ${index + 1}` }}</text>
            <text
              v-if="index > 0"
              class="remove-link"
              @tap="deleteCustomFee(index)"
            >
              删除
            </text>
          </view>
          <view class="category-row compact">
            <view
              v-for="option in customFeeCategoryOptions"
              :key="option.value"
              class="category-chip"
              :class="{ active: fee.category === option.value }"
              @tap="selectCustomFeeCategory(index, option.value)"
            >
              <text>{{ option.label }}</text>
            </view>
          </view>
          <text
            v-if="isLegacyReimbursementCustomFeeCategory(fee.category)"
            class="legacy-fee-note"
          >
            历史类别「{{ getReimbursementCustomFeeCategoryLabel(fee.category) }}」只读保留，提交时原样带回；新报请选工具/杂物/其它。
          </text>
          <input
            v-model="fee.description"
            class="text-input"
            placeholder="说明，例如 6月工具、临时杂物"
          />
          <view class="money-input">
            <text>¥</text>
            <input v-model="fee.amount" type="digit" placeholder="0.00" />
          </view>
        </view>
      </view>

      <button class="ghost-btn" @tap="addCustomFee">添加一项费用</button>
      <view class="notice-strip">
        <text>员工只填写实际发生的费用和凭证；是否分摊、分摊周期和成本归属由管理员处理。</text>
      </view>
    </view>

    <view v-if="currentStep === 'RECEIPTS'" class="section">
      <view class="section-head">
        <text class="section-title">上传支付凭证</text>
        <text class="section-total">{{ receiptCount }} 张</text>
      </view>
      <!--
        2026-11-14：重新提交时凭证是锁死的（防止绕过审核），
        但原来一句话都不说，员工会以为页面卡住了 —— 明确告诉他们去哪儿改。
      -->
      <view v-if="resubmitId" class="notice-strip">
        <text>重新提交时凭证不能在此修改，请到报销详情页的「凭证管理」里调整。</text>
      </view>
      <view class="photo-grid">
        <view
          v-for="(photo, index) in orderShotPhotos"
          :key="`order-${index}-${photo.url}`"
          class="photo-item read-only"
        >
          <image
            :src="photo.url"
            mode="aspectFill"
            @tap="previewOrderShot(index)"
          />
          <view class="photo-tag">
            <text>订单截图</text>
          </view>
        </view>
        <view
          v-for="(photo, index) in receiptUrls"
          :key="`${photo.url}-${index}`"
          class="photo-item"
        >
          <image
            :src="photo.url"
            mode="aspectFill"
            @tap="previewPhoto(index)"
            @error="handleImageError(index)"
          />
          <view
            v-if="!resubmitId"
            class="delete-photo"
            @tap.stop="deletePhoto(index)"
          >
            <text>删除</text>
          </view>
        </view>
        <view v-if="!resubmitId" class="upload-tile" @tap="uploadPhoto">
          <text class="upload-plus">+</text>
          <text>添加凭证</text>
        </view>
      </view>
    </view>

    <view v-if="currentStep === 'CONFIRM'" class="section">
      <text class="section-title">确认提交</text>
      <view class="summary-block">
        <view class="summary-row">
          <text class="label">报销类型</text>
          <text class="value">{{ flowTypeLabel }}</text>
        </view>
        <view class="summary-row">
          <text class="label">支付凭证</text>
          <text class="value">{{ receiptCount }} 张</text>
        </view>
        <view class="summary-row total">
          <text class="label">报销合计</text>
          <text class="value">¥{{ totalReimbursementAmount }}</text>
        </view>
      </view>

      <view v-if="flowType === 'PURCHASE'" class="confirm-list">
        <view
          v-for="list in selectedPurchaseLists"
          :key="list.id"
          class="confirm-row"
        >
          <text>{{ getPurchaseListKindLabel(list) }} · {{ formatDate(list.targetDate) }}</text>
          <text>¥{{ getPurchaseListAmount(list).toFixed(2) }}</text>
        </view>
        <view v-if="shippingFeeAmount > 0" class="confirm-row">
          <text>采购相关运费</text>
          <text>¥{{ shippingFeeAmount.toFixed(2) }}</text>
        </view>
        <view v-if="packagingFeeAmount > 0" class="confirm-row">
          <text>采购相关打包费</text>
          <text>¥{{ packagingFeeAmount.toFixed(2) }}</text>
        </view>
      </view>

      <view v-else class="confirm-list">
        <view
          v-for="(fee, index) in normalizedOperatingFees"
          :key="index"
          class="confirm-row"
        >
          <text>{{ getReimbursementCustomFeeCategoryLabel(fee.category) }} · {{ fee.description }}</text>
          <text>¥{{ fee.amount.toFixed(2) }}</text>
        </view>
      </view>

      <view class="notice-strip">
        <text>提交后进入管理员处理。如果金额和凭证时间不一致，管理员会要求补充说明。</text>
      </view>
    </view>

    <view v-if="currentStep === 'SUCCESS'" class="section success-section">
      <text class="success-title">提交成功</text>
      <text v-if="lastSubmittedReimbursement?.claimNumber" class="success-number">
        {{ lastSubmittedReimbursement.claimNumber }}
      </text>
      <text class="success-amount">¥{{ totalReimbursementAmount }}</text>
      <text class="success-desc">当前状态：待审核。管理员处理后会更新状态。</text>
      <view class="success-actions">
        <button
          v-if="lastSubmittedReimbursement?.id"
          class="primary-btn"
          @tap="goToSubmittedDetail"
        >
          查看详情
        </button>
        <button class="ghost-btn" @tap="goToList">返回列表</button>
      </view>
    </view>

    <view v-if="currentStep !== 'SUCCESS' && !isOfflineMode" class="bottom-actions">
      <button v-if="canGoBack" class="ghost-btn" @tap="goBack">上一步</button>
      <button
        v-if="currentStep !== 'CONFIRM'"
        class="primary-btn"
        @tap="goNext"
      >
        下一步
      </button>
      <button
        v-else
        class="primary-btn"
        :loading="submitting"
        :disabled="submitting"
        @tap="submitReimbursement"
      >
        {{ submitting ? '提交中...' : '确认提交' }}
      </button>
    </view>
  </view>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { onLoad } from '@dcloudio/uni-app';
import {
  deleteReceiptPhoto,
  getPurchaseLists,
  getReimbursementDetail,
  resubmitReimbursement as resubmitReimbursementApi,
  submitReimbursement as submitReimbursementApi,
  getOrderImports,
  uploadReceiptPhoto,
  getPurchaseChannelOptions,
  getStockPurchaseIngredients,
  getIngredientProcurementSkus,
  submitOfflineReimbursement,
  resubmitOfflineReimbursement,
} from '../api/purchasing';
import { sumImportFees } from '../../../utils/order-import-fees';
import {
  getReimbursementCustomFeeCategoryLabel,
  isLegacyReimbursementCustomFeeCategory,
  reimbursementCustomFeeCategoryOptions,
  reimbursementFlowTypeOptions,
  resolveReimbursementCustomFeeCategoryForEdit,
  type ReimbursementCustomFeeCategory,
  type ReimbursementCustomFeeCategoryForDisplay,
} from '../constants/reimbursement';
import {
  calculateReimbursementTotal,
  getPurchaseListKindLabel,
  isPackagingPurchaseList,
  normalizeOperatingExpenseFees,
  validateReimbursementStep,
  type ReimbursementFlowStep,
  type ReimbursementFlowType,
} from './form-state';

interface CustomFee {
  /** 新单只会有三项；历史单的房租/水电/工资原样保留，提交时不能丢 */
  category?: ReimbursementCustomFeeCategoryForDisplay;
  description: string;
  amount: string;
}

interface ReceiptPhoto {
  url: string;
  key: string;
}

type PurchaseFilter = 'ALL' | 'ORDER_DEMAND' | 'STOCK_REPLENISHMENT' | 'PACKAGING';

const completedPurchaseLists = ref<any[]>([]);
const selectedListIds = ref<string[]>([]);
const receiptUrls = ref<ReceiptPhoto[]>([]);
const orderImports = ref<any[]>([]);
const platformShippingFee = ref('');
const platformPackagingFee = ref('');
/** 员工手填过就不再被识别结果覆盖（预填只填空） */
const shippingTouched = ref(false);
const packagingTouched = ref(false);
/** 打开的是已存在的报销单：金额以存下来的为准，不按识别结果重填 */
const restoredFromDraft = ref(false);
const customFees = ref<CustomFee[]>([
  { category: 'TOOLS', description: '', amount: '' },
]);
const submitting = ref(false);
const flowType = ref<ReimbursementFlowType | ''>('');
const currentStep = ref<ReimbursementFlowStep>('TYPE');
const activePurchaseFilter = ref<PurchaseFilter>('ALL');
const resubmitId = ref('');
const lastSubmittedReimbursement = ref<any | null>(null);

const purchaseListFilters: Array<{ label: string; value: PurchaseFilter }> = [
  { label: '全部', value: 'ALL' },
  { label: '日采', value: 'ORDER_DEMAND' },
  { label: '补货', value: 'STOCK_REPLENISHMENT' },
  { label: '包材', value: 'PACKAGING' },
];

const visibleSteps = computed(() => {
  const detailStep =
    flowType.value === 'OPERATING'
      ? { value: 'OPERATING_DETAILS' as const, label: '费用', index: 2 }
      : { value: 'PURCHASE_DETAILS' as const, label: '采购', index: 2 };

  return [
    { value: 'TYPE' as const, label: '类型', index: 1 },
    detailStep,
    { value: 'RECEIPTS' as const, label: '凭证', index: 3 },
    { value: 'CONFIRM' as const, label: '确认', index: 4 },
  ];
});

const stepSubtitle = computed(() => {
  const copy: Record<ReimbursementFlowStep, string> = {
    TYPE: '先选这次报销属于哪类支出',
    PURCHASE_DETAILS: '选择要报销的采购记录',
    OPERATING_DETAILS: '一次可以添加多项经营费用',
    RECEIPTS: '上传能看清金额和支付时间的凭证',
    CONFIRM: '核对无误后再交给管理员处理',
    SUCCESS: '报销申请已进入管理员处理',
  };

  return copy[currentStep.value];
});

const canGoBack = computed(() => {
  return currentStep.value !== 'TYPE' && currentStep.value !== 'SUCCESS';
});

const selectedPurchaseLists = computed(() => {
  const selected = new Set(selectedListIds.value);
  return completedPurchaseLists.value.filter((list) => selected.has(list.id));
});

/** 只选了补货记录：费用已经包含在实付里，不再让员工重复填运费/包装费。 */
const selectedOnlyReplenishment = computed(
  () =>
    selectedPurchaseLists.value.length > 0 &&
    selectedPurchaseLists.value.every(
      (list: any) => list.kind !== 'ORDER_DEMAND',
    ),
);

const filteredPurchaseLists = computed(() => {
  return completedPurchaseLists.value.filter((list) => {
    if (activePurchaseFilter.value === 'ALL') return true;
    if (activePurchaseFilter.value === 'PACKAGING') {
      return isPackagingPurchaseList(list);
    }
    if (activePurchaseFilter.value === 'STOCK_REPLENISHMENT') {
      return list.kind === 'STOCK_REPLENISHMENT' && !isPackagingPurchaseList(list);
    }
    return list.kind === activePurchaseFilter.value;
  });
});

const hasPackagingLists = computed(() => {
  return completedPurchaseLists.value.some((list) => isPackagingPurchaseList(list));
});

const shippingFeeAmount = computed(() => {
  const parsed = Number(platformShippingFee.value);
  return Number.isFinite(parsed) ? parsed : 0;
});

const packagingFeeAmount = computed(() => {
  const parsed = Number(platformPackagingFee.value);
  return Number.isFinite(parsed) ? parsed : 0;
});

const purchaseListsTotal = computed(() => {
  return selectedPurchaseLists.value.reduce(
    (sum, list) => sum + getPurchaseListAmount(list),
    0,
  );
});

const purchaseListsTotalText = computed(() => {
  return purchaseListsTotal.value.toFixed(2);
});

const normalizedOperatingResult = computed(() =>
  normalizeOperatingExpenseFees(customFees.value),
);

const normalizedOperatingFees = computed(() => {
  return normalizedOperatingResult.value.ok
    ? normalizedOperatingResult.value.fees
    : [];
});

const operatingTotalText = computed(() => {
  return normalizedOperatingFees.value
    .reduce((sum, fee) => sum + fee.amount, 0)
    .toFixed(2);
});

const totalAmount = computed(() => {
  if (flowType.value === 'OPERATING') {
    return calculateReimbursementTotal({
      purchaseLists: [],
      selectedListIds: [],
      platformShippingFee: 0,
      platformPackagingFee: 0,
      customFees: customFees.value,
    });
  }

  return calculateReimbursementTotal({
    purchaseLists: completedPurchaseLists.value,
    selectedListIds: selectedListIds.value,
    platformShippingFee: selectedOnlyReplenishment.value
      ? 0
      : platformShippingFee.value,
    platformPackagingFee: selectedOnlyReplenishment.value
      ? 0
      : platformPackagingFee.value,
    customFees: [],
  });
});

const totalReimbursementAmount = computed(() =>
  isOfflineMode.value ? offlineTotalText.value : totalAmount.value.toFixed(2),
);

const flowTypeLabel = computed(() => {
  if (isOfflineMode.value) return '线下现买报销';
  return flowType.value === 'OPERATING' ? '经营费用报销' : '采购报销';
});

/* ==================== 线下现买一站式报销（2026-12-19） ==================== */
const OFFLINE_DRAFT_KEY = 'sk_offline_reimbursement_draft_v1';
const isOfflineMode = ref(false);
const offlineChannelCode = ref('农贸市场');
const offlineChannelOptions = ref<Array<{ code: string; label: string }>>([
  { code: '农贸市场', label: '农贸市场 / 线下散买' },
]);
const offlineChannelPicking = ref(false);
const offlineChannelLabel = computed(() => {
  const hit = offlineChannelOptions.value.find((c) => c.code === offlineChannelCode.value);
  return hit?.label || offlineChannelCode.value || '农贸市场 / 线下散买';
});

const getLocalTodayKey = () => {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
};
const offlineToday = ref(getLocalTodayKey());
const offlineDate = ref(getLocalTodayKey());
const offlineDateLabel = computed(() => {
  const v = offlineDate.value;
  if (!v) return '今天';
  const parts = v.split('-');
  const short = parts.length === 3 ? `${Number(parts[1])}月${Number(parts[2])}日` : v;
  return v === offlineToday.value ? `今天 · ${short}` : short;
});

interface OfflineItemRow {
  localId: string;
  ingredientId: string;
  ingredientName: string;
  ingredientType: string;
  baseUnit: string;
  procurementSkuId: string | null;
  procurementSkuName: string | null;
  isWeight: boolean;
  quantity: number;
  unit: string;
  actualCost: number;
  baseQuantity: number;
}
interface OfflineReceiptPhoto {
  url: string;
  key: string;
  hash?: string;
}

const offlineItems = ref<OfflineItemRow[]>([]);
const offlineReceipts = ref<OfflineReceiptPhoto[]>([]);
const offlineNotes = ref('');
const offlineClientRequestId = ref(`off-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);

const offlineTotalAmount = computed(() =>
  Number(
    offlineItems.value
      .reduce((sum, it) => sum + (Number(it.actualCost) || 0), 0)
      .toFixed(2),
  ),
);
const offlineTotalText = computed(() => offlineTotalAmount.value.toFixed(2));
const offlineCanSubmit = computed(
  () =>
    offlineItems.value.length > 0 &&
    offlineTotalAmount.value > 0 &&
    offlineReceipts.value.length > 0,
);
const offlineHasDraftContent = computed(
  () =>
    offlineItems.value.length > 0 ||
    offlineReceipts.value.length > 0 ||
    offlineNotes.value.trim().length > 0,
);

let offlineDraftTimer: any = null;
const saveOfflineDraft = () => {
  if (resubmitId.value || !isOfflineMode.value) return;
  if (offlineDraftTimer) clearTimeout(offlineDraftTimer);
  offlineDraftTimer = setTimeout(() => {
    try {
      uni.setStorageSync(OFFLINE_DRAFT_KEY, {
        channelCode: offlineChannelCode.value,
        date: offlineDate.value,
        items: offlineItems.value,
        receipts: offlineReceipts.value,
        notes: offlineNotes.value,
      });
    } catch {
      // ignore storage errors
    }
  }, 250);
};
const restoreOfflineDraft = () => {
  if (resubmitId.value) return;
  try {
    const saved = uni.getStorageSync(OFFLINE_DRAFT_KEY);
    if (!saved || typeof saved !== 'object') return;
    if (saved.channelCode) offlineChannelCode.value = saved.channelCode;
    if (saved.date && saved.date <= offlineToday.value) offlineDate.value = saved.date;
    if (Array.isArray(saved.items)) offlineItems.value = saved.items;
    if (Array.isArray(saved.receipts)) offlineReceipts.value = saved.receipts;
    if (typeof saved.notes === 'string') offlineNotes.value = saved.notes;
  } catch {
    // ignore
  }
};
const clearOfflineDraft = () => {
  offlineItems.value = [];
  offlineReceipts.value = [];
  offlineNotes.value = '';
  offlineDate.value = offlineToday.value;
  try {
    uni.removeStorageSync(OFFLINE_DRAFT_KEY);
  } catch {
    // ignore
  }
};

watch([offlineChannelCode, offlineDate, offlineItems, offlineReceipts, offlineNotes], saveOfflineDraft, {
  deep: true,
});

const offlineCatalog = ref<any[]>([]);
const offlineCatalogLoading = ref(false);
const offlineSheetVisible = ref(false);
const offlineEditingIndex = ref(-1);
const offlineIngSearch = ref('');
const offlineDraftSkus = ref<any[]>([]);
const offlineDraftIsWeight = ref(true);
const offlineWeightUnits = [
  { label: '克(g)', value: 'g' },
  { label: '斤', value: '斤' },
  { label: '公斤(kg)', value: 'kg' },
];
const offlineDraftItem = ref({
  ingredientId: '',
  ingredientName: '',
  ingredientType: 'FOOD',
  baseUnit: 'G',
  procurementSkuId: null as string | null,
  procurementSkuName: null as string | null,
  unit: 'g',
  quantityText: '',
  priceMode: 'total' as 'total' | 'unit',
  priceText: '',
});

const filteredOfflineIngredients = computed(() => {
  const kw = offlineIngSearch.value.trim().toLowerCase();
  const list = offlineCatalog.value;
  if (!kw) return list.slice(0, 40);
  return list.filter((it) => String(it.name || '').toLowerCase().includes(kw)).slice(0, 40);
});
const offlineDraftCanSwitchMode = computed(
  () =>
    offlineDraftItem.value.ingredientType === 'FOOD' &&
    String(offlineDraftItem.value.baseUnit).toUpperCase() === 'G' &&
    offlineDraftSkus.value.length > 0,
);

const loadOfflineMetadata = async () => {
  try {
    const chRes: any = await getPurchaseChannelOptions();
    if (chRes?.code === 0 && Array.isArray(chRes.data) && chRes.data.length > 0) {
      offlineChannelOptions.value = chRes.data.map((c: any) => ({
        code: c.code,
        label: c.label || c.code,
      }));
    }
  } catch {
    // keep default
  }
  if (offlineCatalog.value.length === 0) {
    offlineCatalogLoading.value = true;
    try {
      const res: any = await getStockPurchaseIngredients({ pageSize: 500 });
      const rows = Array.isArray(res?.data?.list)
        ? res.data.list
        : Array.isArray(res?.data)
          ? res.data
          : [];
      offlineCatalog.value = rows.map((row: any) => ({
        id: row.ingredientId || row.id,
        name: row.ingredientName || row.name,
        type: row.type || 'FOOD',
        baseUnit: String(row.baseUnit || 'G').toUpperCase(),
        purchaseUnit: row.purchaseUnit || '',
        purchaseToBaseRatio: Number(row.purchaseToBaseRatio || 1),
      }));
    } catch {
      uni.showToast({ title: '原料列表加载失败', icon: 'none' });
    } finally {
      offlineCatalogLoading.value = false;
    }
  }
};

const enterOfflineMode = async () => {
  isOfflineMode.value = true;
  uni.setNavigationBarTitle({ title: '线下现买报销' });
  restoreOfflineDraft();
  await loadOfflineMetadata();
};

const goToReplenishmentImport = () => {
  uni.navigateTo({ url: '/pages/staff-purchasing/replenishment/index' });
};

const openOfflineChannelPicker = () => {
  offlineChannelPicking.value = true;
};
const selectOfflineChannel = (ch: { code: string; label: string }) => {
  offlineChannelCode.value = ch.code;
  offlineChannelPicking.value = false;
};
const onOfflineDateChange = (e: any) => {
  const val = String(e?.detail?.value || '');
  if (val) offlineDate.value = val;
};

const loadSkusForOfflineIngredient = async (ingredientId: string) => {
  offlineDraftSkus.value = [];
  try {
    const res: any = await getIngredientProcurementSkus(ingredientId);
    const list = Array.isArray(res?.data) ? res.data : Array.isArray(res?.data?.list) ? res.data.list : [];
    offlineDraftSkus.value = list.filter((s: any) => s.isActive !== false);
  } catch {
    offlineDraftSkus.value = [];
  }
};

const pickOfflineIngredient = async (ing: any) => {
  offlineDraftItem.value.ingredientId = ing.id;
  offlineDraftItem.value.ingredientName = ing.name;
  offlineDraftItem.value.ingredientType = ing.type || 'FOOD';
  offlineDraftItem.value.baseUnit = String(ing.baseUnit || 'G').toUpperCase();
  offlineDraftItem.value.procurementSkuId = null;
  offlineDraftItem.value.procurementSkuName = null;

  await loadSkusForOfflineIngredient(ing.id);
  const canWeight =
    offlineDraftItem.value.ingredientType === 'FOOD' &&
    offlineDraftItem.value.baseUnit === 'G';

  if (canWeight) {
    offlineDraftIsWeight.value = true;
    offlineDraftItem.value.unit = 'g';
    if (!offlineDraftItem.value.quantityText) offlineDraftItem.value.quantityText = '';
    const marketSku = offlineDraftSkus.value.find(
      (s: any) =>
        s.purchaseChannel === offlineChannelCode.value &&
        String(s.purchaseUnit || '').toLowerCase() === 'kg',
    );
    if (marketSku) {
      offlineDraftItem.value.procurementSkuId = marketSku.id;
      offlineDraftItem.value.procurementSkuName = marketSku.name;
    }
  } else {
    offlineDraftIsWeight.value = false;
    const firstSku =
      offlineDraftSkus.value.find((s: any) => s.isDefault) || offlineDraftSkus.value[0];
    if (firstSku) {
      pickOfflineSku(firstSku);
    } else {
      offlineDraftItem.value.unit = ing.purchaseUnit || (ing.baseUnit === 'ML' ? '瓶' : '件');
    }
    if (!offlineDraftItem.value.quantityText) offlineDraftItem.value.quantityText = '1';
  }
};

const pickOfflineSku = (sku: any) => {
  offlineDraftItem.value.procurementSkuId = sku.id;
  offlineDraftItem.value.procurementSkuName = sku.name;
  offlineDraftItem.value.unit = sku.purchaseUnit || '件';
};

const toggleOfflineDraftMode = () => {
  if (offlineDraftIsWeight.value) {
    offlineDraftIsWeight.value = false;
    const nonLoose =
      offlineDraftSkus.value.find(
        (s: any) => String(s.purchaseUnit || '').toLowerCase() !== 'kg',
      ) || offlineDraftSkus.value[0];
    if (nonLoose) pickOfflineSku(nonLoose);
    offlineDraftItem.value.quantityText = '1';
  } else {
    offlineDraftIsWeight.value = true;
    offlineDraftItem.value.unit = 'g';
    offlineDraftItem.value.procurementSkuId = null;
    offlineDraftItem.value.procurementSkuName = null;
    const loose = offlineDraftSkus.value.find(
      (s: any) =>
        s.purchaseChannel === offlineChannelCode.value &&
        String(s.purchaseUnit || '').toLowerCase() === 'kg',
    );
    if (loose) {
      offlineDraftItem.value.procurementSkuId = loose.id;
      offlineDraftItem.value.procurementSkuName = loose.name;
    }
  }
};

const weightRatioFor = (unit: string) => {
  const u = String(unit || '').toLowerCase();
  if (u === 'kg' || u === '公斤') return 1000;
  if (u === '斤') return 500;
  return 1;
};

const switchOfflineDraftUnit = (unit: string) => {
  const qty = Number(offlineDraftItem.value.quantityText || 0);
  const grams = qty > 0 ? qty * weightRatioFor(offlineDraftItem.value.unit) : 0;
  offlineDraftItem.value.unit = unit;
  if (grams > 0) {
    const converted = grams / weightRatioFor(unit);
    offlineDraftItem.value.quantityText = String(Number(converted.toFixed(3)));
  }
};

const toggleOfflinePriceMode = () => {
  const qty = Number(offlineDraftItem.value.quantityText || 0);
  const pv = Number(offlineDraftItem.value.priceText || 0);
  if (offlineDraftItem.value.priceMode === 'total') {
    offlineDraftItem.value.priceMode = 'unit';
    offlineDraftItem.value.priceText = qty > 0 && pv > 0 ? (pv / qty).toFixed(2) : '';
  } else {
    offlineDraftItem.value.priceMode = 'total';
    offlineDraftItem.value.priceText = qty > 0 && pv > 0 ? (qty * pv).toFixed(2) : '';
  }
};

const computeOfflineDraft = () => {
  const qty = Number(offlineDraftItem.value.quantityText || 0);
  const pv = Number(offlineDraftItem.value.priceText || 0);
  if (qty <= 0 || pv <= 0) return null;
  const totalCost =
    offlineDraftItem.value.priceMode === 'total' ? pv : qty * pv;
  if (offlineDraftIsWeight.value) {
    const grams = Math.round(qty * weightRatioFor(offlineDraftItem.value.unit) * 100) / 100;
    return { totalCost: Number(totalCost.toFixed(2)), baseQty: grams, qty };
  }
  const sku = offlineDraftSkus.value.find(
    (s: any) => s.id === offlineDraftItem.value.procurementSkuId,
  );
  const ratio = Number(sku?.purchaseToBaseRatio || 1);
  return {
    totalCost: Number(totalCost.toFixed(2)),
    baseQty: Math.round(qty * ratio * 100) / 100,
    qty,
  };
};

const offlineDraftPreview = computed(() => {
  const calc = computeOfflineDraft();
  if (!calc) return null;
  if (offlineDraftIsWeight.value) {
    const kg = calc.baseQty / 1000;
    const perKg = kg > 0 ? calc.totalCost / kg : 0;
    const perJin = perKg / 2;
    return {
      left: `入库 ${calc.baseQty}g (${kg.toFixed(2)}kg)`,
      right: `实付 ¥${calc.totalCost.toFixed(2)} · 约 ¥${perKg.toFixed(2)}/kg (¥${perJin.toFixed(2)}/斤)`,
    };
  }
  const perUnit = calc.qty > 0 ? calc.totalCost / calc.qty : 0;
  return {
    left: `入库 ${calc.baseQty}${offlineDraftItem.value.baseUnit === 'ML' ? 'ml' : offlineDraftItem.value.baseUnit === 'G' ? 'g' : '件'}`,
    right: `实付 ¥${calc.totalCost.toFixed(2)} · ¥${perUnit.toFixed(2)}/${offlineDraftItem.value.unit}`,
  };
});

const openOfflineItemSheet = async (index: number) => {
  await loadOfflineMetadata();
  offlineEditingIndex.value = index;
  offlineIngSearch.value = '';
  if (index >= 0) {
    const row = offlineItems.value[index];
    offlineDraftIsWeight.value = row.isWeight;
    offlineDraftItem.value = {
      ingredientId: row.ingredientId,
      ingredientName: row.ingredientName,
      ingredientType: row.ingredientType,
      baseUnit: row.baseUnit,
      procurementSkuId: row.procurementSkuId,
      procurementSkuName: row.procurementSkuName,
      unit: row.unit,
      quantityText: String(row.quantity),
      priceMode: 'total',
      priceText: String(row.actualCost),
    };
    await loadSkusForOfflineIngredient(row.ingredientId);
  } else {
    offlineDraftIsWeight.value = true;
    offlineDraftSkus.value = [];
    offlineDraftItem.value = {
      ingredientId: '',
      ingredientName: '',
      ingredientType: 'FOOD',
      baseUnit: 'G',
      procurementSkuId: null,
      procurementSkuName: null,
      unit: 'g',
      quantityText: '',
      priceMode: 'total',
      priceText: '',
    };
  }
  offlineSheetVisible.value = true;
};

const confirmOfflineItem = () => {
  if (!offlineDraftItem.value.ingredientId) {
    uni.showToast({ title: '请先选择食材或商品', icon: 'none' });
    return;
  }
  const calc = computeOfflineDraft();
  if (!calc) {
    uni.showToast({ title: '请填写正确的数量和金额', icon: 'none' });
    return;
  }
  const row: OfflineItemRow = {
    localId:
      offlineEditingIndex.value >= 0
        ? offlineItems.value[offlineEditingIndex.value].localId
        : `row-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    ingredientId: offlineDraftItem.value.ingredientId,
    ingredientName: offlineDraftItem.value.ingredientName,
    ingredientType: offlineDraftItem.value.ingredientType,
    baseUnit: offlineDraftItem.value.baseUnit,
    procurementSkuId: offlineDraftItem.value.procurementSkuId,
    procurementSkuName: offlineDraftItem.value.procurementSkuName,
    isWeight: offlineDraftIsWeight.value,
    quantity: calc.qty,
    unit: offlineDraftItem.value.unit,
    actualCost: calc.totalCost,
    baseQuantity: calc.baseQty,
  };
  if (offlineEditingIndex.value >= 0) {
    offlineItems.value.splice(offlineEditingIndex.value, 1, row);
  } else {
    offlineItems.value.push(row);
  }
  offlineSheetVisible.value = false;
};

const deleteOfflineEditingItem = () => {
  if (offlineEditingIndex.value >= 0) {
    offlineItems.value.splice(offlineEditingIndex.value, 1);
  }
  offlineSheetVisible.value = false;
};

const formatOfflineItemMeta = (item: OfflineItemRow) => {
  if (item.isWeight) {
    const kg = item.baseQuantity / 1000;
    const perKg = kg > 0 ? item.actualCost / kg : 0;
    return `实重 ${item.baseQuantity}g (${kg.toFixed(2)}kg) · 折合 ¥${perKg.toFixed(2)}/kg`;
  }
  const per = item.quantity > 0 ? item.actualCost / item.quantity : 0;
  return `${item.quantity}${item.unit} · ¥${per.toFixed(2)}/${item.unit}`;
};

const uploadOfflinePhoto = () => {
  const remain = Math.max(1, 10 - offlineReceipts.value.length);
  uni.chooseImage({
    count: remain,
    sizeType: ['compressed'],
    sourceType: ['album', 'camera'],
    success: async (res) => {
      const paths = res.tempFilePaths || [];
      uni.showLoading({ title: '上传中...' });
      try {
        const results = await Promise.all(paths.map((p) => uploadReceiptPhoto(p)));
        const added = results.map((r: any) => ({
          url: r.data.url,
          key: r.data.key,
          hash: r.data.hash || undefined,
        }));
        offlineReceipts.value.push(...added);
        uni.showToast({ title: '上传成功', icon: 'success' });
      } catch (e: any) {
        uni.showToast({ title: e?.message || '上传失败', icon: 'none' });
      } finally {
        uni.hideLoading();
      }
    },
  });
};

const previewOfflinePhoto = (index: number) => {
  uni.previewImage({
    current: index,
    urls: offlineReceipts.value.map((p) => p.url),
  });
};

const removeOfflinePhoto = (index: number) => {
  const photo = offlineReceipts.value[index];
  offlineReceipts.value.splice(index, 1);
  if (photo?.key && !resubmitId.value) {
    void deleteReceiptPhoto(photo.key).catch(() => {});
  }
};

const loadOfflineReimbursementForResubmit = async (id: string) => {
  isOfflineMode.value = true;
  uni.setNavigationBarTitle({ title: '修改线下现买报销' });
  await loadOfflineMetadata();
  try {
    const res: any = await getReimbursementDetail(id);
    if (res?.code !== 0 || !res.data) {
      throw new Error(res?.message || '加载报销单失败');
    }
    const detail = res.data;
    const summary = detail.offlineInboundSummary;
    if (summary?.channelCode) offlineChannelCode.value = summary.channelCode;
    if (summary?.purchaseDate) offlineDate.value = summary.purchaseDate;
    offlineNotes.value = detail.notes || '';
    offlineReceipts.value = (detail.receiptUrls || []).map((url: string, idx: number) => ({
      url,
      key: '',
      hash: Array.isArray(detail.receiptHashes) ? detail.receiptHashes[idx] : undefined,
    }));
    offlineItems.value = (summary?.items || []).map((it: any, idx: number) => {
      const isWeight = String(it.baseUnit || '').toUpperCase() === 'G' && String(it.purchaseUnit || '').toLowerCase() === 'kg';
      return {
        localId: `resub-${idx}-${it.recordId}`,
        ingredientId: it.ingredientId,
        ingredientName: it.ingredientName,
        ingredientType: 'FOOD',
        baseUnit: String(it.baseUnit || 'G').toUpperCase(),
        procurementSkuId: it.procurementSkuId || null,
        procurementSkuName: it.procurementSkuName || null,
        isWeight,
        quantity: isWeight ? Number(it.baseQuantity) : Number(it.quantity),
        unit: isWeight ? 'g' : it.purchaseUnit || '件',
        actualCost: Number(it.actualCost),
        baseQuantity: Number(it.baseQuantity),
      };
    });
  } catch (e: any) {
    uni.showToast({ title: e?.message || '回填失败', icon: 'none' });
  }
};

const submitOffline = async () => {
  if (!offlineCanSubmit.value || submitting.value) return;
  submitting.value = true;
  try {
    const payload = {
      channel: offlineChannelCode.value,
      purchaseDate: offlineDate.value,
      items: offlineItems.value.map((it) => ({
        ingredientId: it.ingredientId,
        procurementSkuId: it.procurementSkuId,
        quantity: it.quantity,
        unit: it.unit,
        actualCost: it.actualCost,
      })),
      receiptUrls: offlineReceipts.value.map((r) => r.url),
      receiptHashes: offlineReceipts.value
        .map((r) => r.hash)
        .filter((h): h is string => Boolean(h)),
      notes: offlineNotes.value.trim() || undefined,
      clientRequestId: resubmitId.value ? undefined : offlineClientRequestId.value,
    };
    const res: any = resubmitId.value
      ? await resubmitOfflineReimbursement(resubmitId.value, payload)
      : await submitOfflineReimbursement(payload);
    if (res?.code !== 0) {
      throw new Error(res?.message || '提交失败');
    }
    lastSubmittedReimbursement.value = res.data;
    if (!resubmitId.value) clearOfflineDraft();
    currentStep.value = 'SUCCESS';
    uni.showToast({ title: '已提交，待管理员审核', icon: 'success' });
  } catch (e: any) {
    uni.showToast({ title: e?.message || '提交失败', icon: 'none' });
  } finally {
    submitting.value = false;
  }
};

onLoad((options: any) => {
  initializePage(options || {});
});

const initializePage = async (options: any) => {
  const purchaseListId = options.purchaseListId ? `${options.purchaseListId}` : '';
  resubmitId.value = options.resubmitId ? `${options.resubmitId}` : '';

  if (resubmitId.value) {
    if (options.mode === 'offline') {
      await loadOfflineReimbursementForResubmit(resubmitId.value);
      return;
    }
    await loadExistingReimbursement(resubmitId.value);
    return;
  }

  if (purchaseListId) {
    flowType.value = 'PURCHASE';
    currentStep.value = 'PURCHASE_DETAILS';
  }

  await loadCompletedPurchaseLists();

  if (purchaseListId) {
    selectLoadedPurchaseList(purchaseListId);
  }
};

const selectLoadedPurchaseList = (purchaseListId: string) => {
  const loaded = completedPurchaseLists.value.some(
    (list) => list.id === purchaseListId,
  );

  if (!loaded) {
    uni.showToast({
      title: '这条记录现在不能报销（可能已报销或作废），请回补货列表重新进入',
      icon: 'none',
    });
    return;
  }

  selectedListIds.value = Array.from(
    new Set([...selectedListIds.value, purchaseListId]),
  );
};

const mergePurchaseLists = (lists: any[]) => {
  const map = new Map<string, any>();
  [...completedPurchaseLists.value, ...lists].forEach((list) => {
    if (list?.id && !list.voidedAt) {
      map.set(list.id, list);
    }
  });
  completedPurchaseLists.value = Array.from(map.values());
};

const loadCompletedPurchaseLists = async (extraLists: any[] = []) => {
  try {
    const res: any = await getPurchaseLists({
      status: 'COMPLETED',
      excludeReimbursed: true,
      pageSize: 100,
    });

    if (res.code === 0) {
      completedPurchaseLists.value = Array.isArray(res.data?.list)
        ? res.data.list.filter((list: any) => !list.voidedAt)
        : [];
      mergePurchaseLists(extraLists);
    } else {
      uni.showToast({ title: res.message || '加载失败', icon: 'none' });
    }
  } catch (error: any) {
    console.error('加载采购清单失败', error);
    uni.showToast({ title: '加载失败', icon: 'none' });
    mergePurchaseLists(extraLists);
  }
};

const loadExistingReimbursement = async (id: string) => {
  try {
    uni.showLoading({ title: '加载中...' });
    const res: any = await getReimbursementDetail(id);

    if (res.code !== 0) {
      uni.showToast({ title: res.message || '加载失败', icon: 'none' });
      return;
    }

    const data = res.data || {};
    const existingLists = Array.isArray(data.purchaseLists)
      ? data.purchaseLists
      : [];

    flowType.value = existingLists.length > 0 ? 'PURCHASE' : 'OPERATING';
    currentStep.value =
      flowType.value === 'PURCHASE' ? 'PURCHASE_DETAILS' : 'OPERATING_DETAILS';
    selectedListIds.value = existingLists.map((list: any) => list.id);
    platformShippingFee.value = data.platformShippingFee?.toString() || '';
    platformPackagingFee.value = data.platformPackagingFee?.toString() || '';
    restoredFromDraft.value = true;
    customFees.value =
      Array.isArray(data.customFees) && data.customFees.length > 0
        ? data.customFees.map((fee: any) => ({
            // 老单的 RENT/PAYROLL 原样保留；只有缺类别时才按描述推断。
            // 不能因为新增选项里没有房租/工资，就把历史类别改写成「其它」。
            category: resolveReimbursementCustomFeeCategoryForEdit(
              fee.category,
              fee.description,
            ),
            description: fee.description || '',
            amount: fee.amount?.toString() || '',
          }))
        : [{ category: 'TOOLS', description: '', amount: '' }];
    receiptUrls.value = Array.isArray(data.receiptUrls)
      ? data.receiptUrls.map((url: string, index: number) => ({
          url,
          key: `existing_${index}`,
        }))
      : [];

    await loadCompletedPurchaseLists(existingLists);
  } catch (error: any) {
    console.error('加载报销单失败', error);
    uni.showToast({ title: '加载失败', icon: 'none' });
  } finally {
    uni.hideLoading();
  }
};

const selectFlowType = (type: ReimbursementFlowType) => {
  flowType.value = type;
  if (type === 'OPERATING' && customFees.value.length === 0) {
    customFees.value = [{ category: 'TOOLS', description: '', amount: '' }];
  }
};

const goNext = () => {
  const validation = validateCurrentStep();
  if (!validation.ok) {
    uni.showToast({ title: validation.message || '请补充信息', icon: 'none' });
    return;
  }

  if (currentStep.value === 'TYPE') {
    currentStep.value =
      flowType.value === 'OPERATING' ? 'OPERATING_DETAILS' : 'PURCHASE_DETAILS';
    return;
  }

  if (
    currentStep.value === 'PURCHASE_DETAILS' ||
    currentStep.value === 'OPERATING_DETAILS'
  ) {
    if (importsLoading.value) {
      uni.showToast({ title: '正在读取订单凭证金额，请稍等', icon: 'none' });
      return;
    }
    currentStep.value = 'RECEIPTS';
    return;
  }

  if (currentStep.value === 'RECEIPTS') {
    currentStep.value = 'CONFIRM';
  }
};

const goBack = () => {
  if (currentStep.value === 'CONFIRM') {
    currentStep.value = 'RECEIPTS';
    return;
  }

  if (currentStep.value === 'RECEIPTS') {
    currentStep.value =
      flowType.value === 'OPERATING' ? 'OPERATING_DETAILS' : 'PURCHASE_DETAILS';
    return;
  }

  currentStep.value = 'TYPE';
};

const voucherFromImports = computed<number | null>(() => {
  const confirmed = orderImports.value.filter(
    (item) => item.status === 'CONFIRMED',
  );
  if (confirmed.length === 0) return null;
  return confirmed.reduce(
    (sum, item) => sum + Number(item.paid ?? item.subtotal ?? 0),
    0,
  );
});

const voucherInput = ref('');
const voucherTouched = ref(false);
const voucherEffective = computed<number | null>(() => {
  if (voucherTouched.value) {
    const parsed = Number(voucherInput.value);
    return Number.isFinite(parsed) && voucherInput.value.trim() !== ''
      ? Math.round(parsed * 100) / 100
      : null;
  }
  return voucherFromImports.value;
});

const personalAmount = computed(() =>
  orderImports.value
    .filter((item) => item.status === 'CONFIRMED')
    .reduce((sum, item) => sum + Number(item.summary?.personalAmount ?? 0), 0),
);

const privateReceiptKeys = computed<string[]>(() =>
  orderImports.value
    .filter((item) => item.status === 'CONFIRMED')
    .flatMap((item) => (item.imageKeys || []) as string[]),
);

/**
 * 第二步确认过的订单截图，在这里当只读凭证显示（2026-11-07）。
 * 图来自识别结果里的签名图址，和「订单识别」页看到的是同一张。
 */
const orderShotPhotos = computed<Array<{ url: string }>>(() =>
  orderImports.value
    .filter((item) => item.status === 'CONFIRMED')
    .flatMap((item) =>
      ((item.imageUrls || []) as string[])
        .filter(Boolean)
        .map((url) => ({ url })),
    ),
);

/** 凭证总张数：订单截图 + 员工手动上传，和提交时校验的口径一致 */
const receiptCount = computed(
  () => receiptUrls.value.length + privateReceiptKeys.value.length,
);

const receiptPreviewUrls = computed<string[]>(() => [
  ...orderShotPhotos.value.map((photo) => photo.url),
  ...receiptUrls.value.map((photo) => photo.url),
]);

const differenceAmount = computed(() => {
  if (voucherEffective.value === null) return 0;
  return Math.round((voucherEffective.value - totalAmount.value) * 100) / 100;
});

let importsSeq = 0;
const importsLoading = ref(false);

const loadOrderImports = async () => {
  if (flowType.value !== 'PURCHASE' || selectedListIds.value.length === 0) {
    orderImports.value = [];
    importsLoading.value = false;
    return;
  }
  const snapshot = selectedListIds.value.join(',');
  const seq = ++importsSeq;
  importsLoading.value = true;
  try {
    const results = await Promise.all(
      selectedListIds.value.map((id) => getOrderImports(id)),
    );
    // 用户可能已经改了勾选；晚到的旧结果直接丢掉，避免金额/凭证串单。
    if (seq !== importsSeq || snapshot !== selectedListIds.value.join(',')) {
      return;
    }
    orderImports.value = results.flatMap((res: any) =>
      res.code === 0 ? res.data || [] : [],
    );
  } catch {
    if (seq === importsSeq) orderImports.value = [];
  } finally {
    if (seq === importsSeq) importsLoading.value = false;
  }
};

watch(
  () => [flowType.value, selectedListIds.value.join(',')],
  () => {
    voucherTouched.value = false;
    voucherInput.value = '';
    // 换清单后重新按识别结果预填运费/包装费，除非员工已经手填过。
    shippingTouched.value = false;
    packagingTouched.value = false;
    void loadOrderImports();
  },
);

watch(voucherFromImports, (value) => {
  if (!voucherTouched.value) {
    voucherInput.value = value === null ? '' : value.toFixed(2);
  }
});

/**
 * 运费/包装费预填：只取「日采清单」里已确认的识别记录，多笔订单自动相加。
 * 补货/包材清单的运费不进这条线（业务规则：运费/包装费只归日采）。
 */
const feesFromImports = computed(() => {
  const dailyIds = new Set(
    selectedPurchaseLists.value
      .filter(
        (list) => list.kind === 'ORDER_DEMAND' && !isPackagingPurchaseList(list),
      )
      .map((list) => list.id as string),
  );
  const confirmed = orderImports.value.filter(
    (item: any) =>
      item.status === 'CONFIRMED' && dailyIds.has(String(item.purchaseListId)),
  );
  return sumImportFees(confirmed);
});

watch(feesFromImports, (value) => {
  // 只填空：员工已经填过的数不动（后端也会按总额校验，别把人改的覆盖掉）。
  if (restoredFromDraft.value) return;
  if (!shippingTouched.value) {
    platformShippingFee.value = value.shipping > 0 ? value.shipping.toFixed(2) : '';
  }
  if (!packagingTouched.value) {
    platformPackagingFee.value =
      value.packaging > 0 ? value.packaging.toFixed(2) : '';
  }
});

const validateCurrentStep = () => {
  return validateReimbursementStep({
    currentStep: currentStep.value,
    flowType: flowType.value,
    selectedListIds: selectedListIds.value,
    customFees: customFees.value,
    receiptUrls: receiptUrls.value,
    privateReceiptCount: privateReceiptKeys.value.length,
    purchaseLists: completedPurchaseLists.value,
  });
};

const isStepDone = (step: ReimbursementFlowStep) => {
  const order = visibleSteps.value.map((item) => item.value);
  return order.indexOf(step) < order.indexOf(currentStep.value);
};

const togglePurchaseList = (id: string) => {
  if (selectedListIds.value.includes(id)) {
    selectedListIds.value = selectedListIds.value.filter((item) => item !== id);
    return;
  }

  selectedListIds.value = [...selectedListIds.value, id];
};

const getPurchaseItems = (list: any) => {
  return Array.isArray(list?.items) ? list.items : [];
};

const getPurchaseListAmount = (list: any) => {
  const amount = Number(
    list?.kind === 'STOCK_REPLENISHMENT' &&
      list?.reimbursementAmount !== null &&
      list?.reimbursementAmount !== undefined
      ? list.reimbursementAmount
      : list?.totalActualCost ?? list?.totalEstimatedCost ?? 0,
  );
  return Number.isFinite(amount) ? amount : 0;
};

const getPurchaseListSummary = (list: any) => {
  const items = getPurchaseItems(list);
  if (items.length === 0) {
    return getPurchaseListKindLabel(list) === '包材' ? '包材清单' : '采购清单';
  }

  return items
    .slice(0, 3)
    .map((item: any) => item.ingredientName || item.name || '采购项')
    .join('、');
};

const addCustomFee = () => {
  customFees.value.push({ category: 'OTHER', description: '', amount: '' });
};

const selectCustomFeeCategory = (
  index: number,
  category: ReimbursementCustomFeeCategory,
) => {
  const fee = customFees.value[index];
  if (!fee) return;

  fee.category = category;
};

const deleteCustomFee = (index: number) => {
  if (index === 0 || customFees.value.length <= 1) return;
  customFees.value.splice(index, 1);
};

const uploadPhoto = () => {
  uni.chooseImage({
    count: Math.max(1, 10 - receiptUrls.value.length - privateReceiptKeys.value.length),
    sizeType: ['compressed'],
    sourceType: ['album', 'camera'],
    success: async (res) => {
      const tempFilePaths = res.tempFilePaths || [];
      uni.showLoading({ title: '上传中...' });

      try {
        const results = await Promise.all(
          tempFilePaths.map((filePath) => uploadReceiptPhoto(filePath)),
        );
        const photos = results.map((result: any) => ({
          url: result.data.url,
          key: result.data.key,
        }));
        receiptUrls.value.push(...photos);
        uni.showToast({ title: '上传成功', icon: 'success' });
      } catch (error: any) {
        uni.showToast({ title: error.message || '上传失败', icon: 'none' });
      } finally {
        uni.hideLoading();
      }
    },
  });
};

const deletePhoto = async (index: number) => {
  const photo = receiptUrls.value[index];
  if (!photo) return;

  try {
    if (photo.key && !photo.key.startsWith('existing_')) {
      await deleteReceiptPhoto(photo.key);
    }
    receiptUrls.value.splice(index, 1);
    uni.showToast({ title: '已删除', icon: 'success' });
  } catch (error: any) {
    console.error('删除照片失败', error);
    uni.showToast({ title: error.message || '删除失败', icon: 'none' });
  }
};

const previewOrderShot = (index: number) => {
  const urls = receiptPreviewUrls.value;
  uni.previewImage({
    urls,
    current: urls[index],
  });
};

const previewPhoto = (index: number) => {
  // 订单截图排在最前面，点手动上传的那张时要跳过前面几张。
  const offset = orderShotPhotos.value.length;
  const urls = receiptPreviewUrls.value;
  uni.previewImage({
    urls,
    current: urls[offset + index],
  });
};

const handleImageError = (index: number) => {
  console.error('报销凭证图片加载失败', index);
  uni.showToast({ title: '图片加载失败', icon: 'none' });
};

/** 提交失败时用弹窗说完整（toast 只有两行，后端说明常被截断） */
const showSubmitError = (message: string) => {
  uni.showModal({
    title: '提交失败',
    content: message,
    showCancel: false,
    confirmText: '知道了',
  });
};

const submitReimbursement = async () => {
  // 连点保护：按钮的 disabled 要等一次渲染才生效，第二次点击仍可能再发一次请求，
  // 第一笔已建单、第二笔就会撞「已提交过报销」（2026-11-14）。
  if (submitting.value) {
    return;
  }

  const validation = validateCurrentStep();
  if (!validation.ok) {
    uni.showToast({ title: validation.message || '请补充信息', icon: 'none' });
    return;
  }

  if (totalAmount.value <= 0) {
    uni.showToast({ title: '报销金额需大于0', icon: 'none' });
    return;
  }

  if (flowType.value === 'PURCHASE' && importsLoading.value) {
    uni.showToast({ title: '正在读取订单凭证金额，请稍等', icon: 'none' });
    return;
  }

  if (
    flowType.value === 'PURCHASE' &&
    voucherEffective.value !== null &&
    voucherEffective.value < totalAmount.value
  ) {
    uni.showToast({ title: '报销金额不能超过凭证金额', icon: 'none' });
    return;
  }

  submitting.value = true;

  try {
    const urls = receiptUrls.value.map((photo) => photo.url);
    const payload =
      flowType.value === 'OPERATING'
        ? {
            purchaseListIds: [],
            receiptUrls: urls,
            totalActualCost: totalAmount.value,
            platformShippingFee: 0,
            platformPackagingFee: 0,
            customFees: normalizedOperatingFees.value,
          }
        : {
            purchaseListIds: selectedListIds.value,
            receiptUrls: urls,
            receiptKeys: privateReceiptKeys.value,
            voucherAmount: voucherEffective.value ?? undefined,
            differenceNote:
              personalAmount.value > 0
                ? `含个人采购 ¥${personalAmount.value.toFixed(2)}`
                : undefined,
            totalActualCost: totalAmount.value,
            platformShippingFee: selectedOnlyReplenishment.value
              ? 0
              : shippingFeeAmount.value,
            platformPackagingFee: selectedOnlyReplenishment.value
              ? 0
              : packagingFeeAmount.value,
            customFees: [],
          };

    const res: any = resubmitId.value
      ? await resubmitReimbursementApi(resubmitId.value, payload)
      : await submitReimbursementApi(payload);

    if (res.code === 0) {
      lastSubmittedReimbursement.value = res.data || null;
      currentStep.value = 'SUCCESS';
      return;
    }

    showSubmitError(res.message || '提交失败，请稍后重试');
  } catch (error: any) {
    console.error('提交报销申请失败', error);
    showSubmitError(error.message || '提交失败，请稍后重试');
  } finally {
    submitting.value = false;
  }
};

const goToSubmittedDetail = () => {
  if (!lastSubmittedReimbursement.value?.id) return;

  uni.redirectTo({
    url: `/pages/staff-purchasing/reimbursement/detail?id=${lastSubmittedReimbursement.value.id}`,
  });
};

const goToList = () => {
  uni.redirectTo({
    url: '/pages/staff-purchasing/reimbursement/list',
  });
};

const formatDate = (dateStr: string) => {
  if (!dateStr) return '-';
  const date = new Date(dateStr);
  const month = date.getMonth() + 1;
  const day = date.getDate();
  return `${month}月${day}日`;
};
</script>

<style scoped lang="scss">
.submit-reimbursement-page {
  min-height: 100vh;
  padding-bottom: calc(170rpx + env(safe-area-inset-bottom));
  background-color: #fbfcf7;
  padding-top: 16rpx;
}

.step-hint {
  display: block;
  padding: 8rpx 32rpx 0;
  color: #6b6653;
  font-size: 24rpx;
  line-height: 1.5;
}

.step-indicator {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 10rpx;
  padding: 20rpx 24rpx;
  background-color: #ffffff;
}

.step-dot {
  min-width: 0;
  height: 64rpx;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8rpx;
  border-radius: 8rpx;
  color: #6b6653;
  background-color: #eef2e4;

  &.active {
    color: #f3eddd;
    background-color: #1e3a2f;
  }

  &.done {
    color: #7a5c28;
    background-color: #eef2e4;
  }
}

.dot-index,
.dot-label {
  font-size: 22rpx;
  white-space: nowrap;
}

.section {
  margin: 24rpx 24rpx 0;
  padding: 28rpx;
  border-radius: 8rpx;
  background-color: #ffffff;
}

.section-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16rpx;
  margin-bottom: 22rpx;
}

.section-title {
  display: block;
  margin-bottom: 22rpx;
  color: #26261f;
  font-size: 30rpx;
  font-weight: 700;
}

.section-head .section-title {
  margin-bottom: 0;
}

.section-total {
  flex-shrink: 0;
  color: #7a5c28;
  font-size: 26rpx;
  font-weight: 700;
}

.type-options,
.purchase-list,
.expense-list,
.confirm-list {
  display: flex;
  flex-direction: column;
  gap: 18rpx;
}

.type-option,
.purchase-item,
.expense-item,
.summary-block,
.confirm-row {
  border: 1rpx solid #e5e8d4;
  border-radius: 8rpx;
  background-color: #ffffff;
}

.type-option,
.purchase-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 18rpx;
  padding: 24rpx;

  &.selected {
    border-color: #1e3a2f;
    background-color: #eef2e4;
  }
}

.type-copy,
.purchase-main {
  flex: 1;
  min-width: 0;
}

.type-title,
.purchase-date,
.expense-title {
  display: block;
  color: #26261f;
  font-size: 28rpx;
  font-weight: 700;
}

.type-desc,
.purchase-order,
.purchase-summary,
.purchase-meta,
.empty-desc,
.success-desc {
  display: block;
  margin-top: 8rpx;
  color: #6b6653;
  font-size: 24rpx;
  line-height: 1.5;
}

.type-check,
.select-state {
  flex-shrink: 0;
  min-width: 80rpx;
  color: #7a5c28;
  font-size: 24rpx;
  font-weight: 700;
  text-align: right;
}

.notice-strip {
  margin-top: 22rpx;
  padding: 20rpx;
  border-radius: 8rpx;
  color: #7a5c28;
  background-color: #f6efe0;
  font-size: 24rpx;
  line-height: 1.55;
}

.filter-tabs,
.category-row {
  display: flex;
  gap: 12rpx;
  margin-bottom: 22rpx;
  overflow-x: auto;
}

.filter-tab,
.category-chip {
  flex-shrink: 0;
  min-height: 58rpx;
  padding: 0 22rpx;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: 8rpx;
  color: #26261f;
  background-color: #eef2e4;
  font-size: 24rpx;

  &.active {
    color: #ffffff;
    background-color: #1e3a2f;
  }
}

.category-row.compact {
  flex-wrap: wrap;
  overflow: visible;
}

/* 老单据的房租/工资类别：只展示原文，不参与新增选项 */
.legacy-fee-note {
  display: block;
  margin: -8rpx 0 14rpx;
  padding: 10rpx 14rpx;
  border-radius: 8rpx;
  background-color: #f6efe0;
  color: #7a5c28;
  font-size: 22rpx;
  line-height: 1.5;
}

.purchase-title-row,
.expense-head,
.summary-row,
.confirm-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16rpx;
}

.purchase-kind {
  flex-shrink: 0;
  padding: 4rpx 12rpx;
  border-radius: 8rpx;
  color: #f3eddd;
  background-color: #1e3a2f;
  font-size: 22rpx;
  font-weight: 700;
}

.empty-state {
  padding: 56rpx 24rpx;
  text-align: center;
  border-radius: 8rpx;
  background-color: #eef2e4;
}

.empty-title {
  display: block;
  color: #26261f;
  font-size: 28rpx;
  font-weight: 700;
}

.fee-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 18rpx;
  margin-top: 22rpx;
}

.field-label {
  display: block;
  margin-bottom: 10rpx;
  color: #26261f;
  font-size: 24rpx;
  font-weight: 600;
}

.money-input,
.text-input {
  min-height: 78rpx;
  box-sizing: border-box;
  border-radius: 8rpx;
  background-color: #eef2e4;
}

.money-input {
  display: flex;
  align-items: center;
  gap: 10rpx;
  padding: 0 20rpx;

  text {
    color: #6b6653;
    font-size: 26rpx;
  }

  input {
    flex: 1;
    min-width: 0;
    font-size: 28rpx;
  }
}

.text-input {
  width: 100%;
  margin-bottom: 14rpx;
  padding: 0 20rpx;
  font-size: 26rpx;
}

.expense-item {
  padding: 22rpx;
}

.expense-head {
  margin-bottom: 18rpx;
}

.remove-link {
  color: #b4553f;
  font-size: 24rpx;
}

.ghost-btn,
.primary-btn {
  height: 82rpx;
  border-radius: 8rpx;
  font-size: 28rpx;
  font-weight: 700;
  line-height: 82rpx;
}

.ghost-btn {
  color: #26261f;
  background-color: #eef2e4;
}

.primary-btn {
  color: #ffffff;
  background-color: #1e3a2f;
}

.photo-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 14rpx;
}

.photo-item,
.upload-tile {
  aspect-ratio: 1;
  border-radius: 8rpx;
  overflow: hidden;
  background-color: #eef2e4;
}

.photo-item {
  position: relative;

  image {
    width: 100%;
    height: 100%;
  }
}

.delete-photo {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  height: 42rpx;
  display: flex;
  align-items: center;
  justify-content: center;
  color: #ffffff;
  background-color: rgba(0, 0, 0, 0.58);
  font-size: 22rpx;
}

.photo-tag {
  position: absolute;
  left: 0;
  bottom: 0;
  padding: 0 10rpx;
  height: 36rpx;
  display: flex;
  align-items: center;
  color: #ffffff;
  background-color: rgba(0, 0, 0, 0.58);
  font-size: 20rpx;
  border-top-right-radius: 8rpx;
}

.upload-tile {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  color: #6b6653;
  font-size: 24rpx;
  border: 2rpx dashed #e5e8d4;
}

.upload-plus {
  margin-bottom: 8rpx;
  font-size: 44rpx;
  line-height: 1;
}

.summary-block {
  padding: 22rpx;
  margin-bottom: 18rpx;
}

.summary-row {
  padding: 10rpx 0;

  .label {
    color: #6b6653;
    font-size: 25rpx;
  }

  .value {
    color: #26261f;
    font-size: 26rpx;
    font-weight: 700;
  }

  &.total .value {
    color: #7a5c28;
    font-size: 34rpx;
  }
}

.confirm-row {
  padding: 18rpx 20rpx;
  color: #26261f;
  font-size: 24rpx;
}

.success-section {
  text-align: center;
}

.success-title {
  display: block;
  color: #1e3a2f;
  font-size: 38rpx;
  font-weight: 800;
}

.success-number {
  display: block;
  margin-top: 16rpx;
  color: #26261f;
  font-size: 28rpx;
  font-weight: 700;
}

.success-amount {
  display: block;
  margin-top: 18rpx;
  color: #b08d4f;
  font-size: 44rpx;
  font-weight: 800;
}

.success-actions {
  display: flex;
  gap: 18rpx;
  margin-top: 30rpx;

  button {
    flex: 1;
  }
}

.bottom-actions {
  position: fixed;
  left: 0;
  right: 0;
  bottom: 0;
  z-index: 10;
  display: flex;
  gap: 18rpx;
  padding: 20rpx 24rpx calc(28rpx + env(safe-area-inset-bottom));
  background-color: #ffffff;
  box-shadow: 0 -8rpx 24rpx rgba(30, 46, 36, 0.08);

  button {
    flex: 1;
  }
}

.voucher-card {
  margin-top: 16rpx;
  background: #fbf1dd;
  border: 1rpx solid #efdcb8;
  border-radius: 16rpx;
  padding: 16rpx 18rpx;
  display: flex;
  flex-direction: column;
  gap: 8rpx;
}

.voucher-row {
  display: flex;
  justify-content: space-between;
  font-size: 23rpx;
  color: #6b6653;
}

.voucher-input {
  display: flex;
  align-items: center;
  gap: 4rpx;
  font-size: 23rpx;
  color: #6b6653;
}

.voucher-input input {
  min-width: 140rpx;
  text-align: right;
  font-size: 23rpx;
  color: #26261f;
}

.voucher-row .warn {
  color: #a8742a;
  font-weight: 700;
}

.voucher-note {
  font-size: 21rpx;
  color: #7a5a20;
  line-height: 1.5;
}

.offline-featured {
  border: 2rpx solid #1e3a2f;
  background-color: #eef2e4;
}

.offline-title-row {
  display: flex;
  align-items: center;
  gap: 12rpx;
}

.offline-title {
  color: #1e3a2f;
}

.offline-badge {
  padding: 2rpx 10rpx;
  border-radius: 6rpx;
  background-color: #1e3a2f;
  color: #f3eddd;
  font-size: 20rpx;
  font-weight: 600;
}

.offline-go {
  color: #1e3a2f;
  min-width: 110rpx;
}

.shortcut-strip {
  background-color: #eef2e4;
  color: #1e3a2f;
  font-weight: 600;
}

.offline-page {
  padding-bottom: 180rpx;
  display: flex;
  flex-direction: column;
  gap: 20rpx;
}

.offline-draft-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0 6rpx;
  font-size: 22rpx;
  color: #6b6653;
}

.offline-draft-clear {
  color: #b4553f;
  font-weight: 600;
}

.offline-card {
  background: #ffffff;
  border: 1rpx solid #e5e8d4;
  border-radius: 14rpx;
  padding: 22rpx;
}

.offline-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 16rpx 0;

  & + & {
    border-top: 1rpx solid #f0efe6;
  }
}

.offline-label {
  font-size: 26rpx;
  color: #6b6653;
}

.offline-val {
  display: flex;
  align-items: center;
  gap: 8rpx;
}

.offline-tag {
  padding: 4rpx 14rpx;
  border-radius: 8rpx;
  background: #eef2e4;
  color: #1e3a2f;
  font-size: 24rpx;
  font-weight: 700;
}

.offline-val-text {
  font-size: 26rpx;
  font-weight: 600;
  color: #26261f;
}

.offline-chev {
  color: #8a8472;
  font-size: 28rpx;
}

.offline-card-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 18rpx;
}

.offline-card-title {
  font-size: 28rpx;
  font-weight: 700;
  color: #26261f;
}

.offline-card-total {
  font-size: 28rpx;
  font-weight: 800;
  color: #7a5c28;
}

.offline-card-sub {
  font-size: 22rpx;
  color: #6b6653;
}

.offline-empty {
  padding: 36rpx 16rpx;
  text-align: center;
  background: #f6f3eb;
  border-radius: 10rpx;
  margin-bottom: 16rpx;
}

.offline-empty-title {
  display: block;
  font-size: 26rpx;
  font-weight: 700;
  color: #26261f;
}

.offline-empty-desc {
  display: block;
  margin-top: 8rpx;
  font-size: 22rpx;
  color: #6b6653;
  line-height: 1.5;
}

.offline-items {
  display: flex;
  flex-direction: column;
  gap: 14rpx;
  margin-bottom: 16rpx;
}

.offline-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16rpx;
  padding: 18rpx;
  border-radius: 10rpx;
  background: #faf7f0;
  border: 1rpx solid #ebe6d8;
}

.offline-item-main {
  flex: 1;
  min-width: 0;
}

.offline-item-title-row {
  display: flex;
  align-items: center;
  gap: 10rpx;
}

.offline-item-name {
  font-size: 26rpx;
  font-weight: 700;
  color: #26261f;
}

.offline-item-chip {
  padding: 2rpx 10rpx;
  border-radius: 6rpx;
  background: #eef2e4;
  color: #1e3a2f;
  font-size: 20rpx;
}

.offline-item-meta {
  display: block;
  margin-top: 6rpx;
  font-size: 22rpx;
  color: #6b6653;
}

.offline-item-right {
  text-align: right;
  flex-shrink: 0;
}

.offline-item-cost {
  display: block;
  font-size: 30rpx;
  font-weight: 800;
  color: #26261f;
}

.offline-item-edit {
  display: block;
  margin-top: 4rpx;
  font-size: 20rpx;
  color: #6b6653;
}

.offline-add-btn {
  width: 100%;
  height: 78rpx;
  line-height: 78rpx;
  border-radius: 10rpx;
  border: 2rpx dashed rgba(30, 58, 47, 0.45);
  background: #eef2e4;
  color: #1e3a2f;
  font-size: 26rpx;
  font-weight: 700;
}

.offline-tip {
  display: block;
  margin-top: 14rpx;
  font-size: 21rpx;
  color: #6b6653;
  line-height: 1.5;
}

.offline-note-row {
  display: flex;
  align-items: center;
  gap: 16rpx;
}

.offline-note-input {
  flex: 1;
  text-align: right;
  font-size: 25rpx;
  color: #26261f;
}

.offline-footer {
  position: fixed;
  left: 0;
  right: 0;
  bottom: 0;
  z-index: 20;
  padding: 18rpx 24rpx calc(24rpx + env(safe-area-inset-bottom));
  background: #ffffff;
  box-shadow: 0 -8rpx 24rpx rgba(30, 46, 36, 0.08);
}

.offline-submit-btn {
  width: 100%;
  height: 86rpx;
  line-height: 86rpx;
  border-radius: 12rpx;
  background: #1e3a2f;
  color: #f3eddd;
  font-size: 29rpx;
  font-weight: 700;

  &[disabled] {
    background: #a8b5ae;
    color: #f5f5f0;
  }
}

.offline-footer-hint {
  display: block;
  margin-top: 10rpx;
  text-align: center;
  font-size: 21rpx;
  color: #6b6653;
}

.off-sheet-mask {
  position: fixed;
  inset: 0;
  background: rgba(18, 28, 23, 0.55);
  z-index: 120;
  display: flex;
  align-items: flex-end;
}

.off-sheet {
  width: 100%;
  max-height: 84vh;
  background: #faf7f0;
  border-radius: 24rpx 24rpx 0 0;
  padding: 26rpx 24rpx calc(28rpx + env(safe-area-inset-bottom));
  box-sizing: border-box;
}

.off-sheet-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  margin-bottom: 18rpx;
}

.off-sheet-title {
  display: block;
  font-size: 30rpx;
  font-weight: 800;
  color: #26261f;
}

.off-sheet-sub {
  display: block;
  margin-top: 4rpx;
  font-size: 22rpx;
  color: #6b6653;
}

.off-sheet-del {
  font-size: 24rpx;
  color: #b4553f;
  font-weight: 600;
}

.off-picker-list {
  max-height: 50vh;
}

.off-picker-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 24rpx 12rpx;
  border-bottom: 1rpx solid #ebe6d8;
}

.off-picker-name {
  font-size: 28rpx;
  color: #26261f;
}

.off-picker-cur {
  font-size: 22rpx;
  color: #1e3a2f;
  font-weight: 700;
}

.off-search-input {
  width: 100%;
  height: 74rpx;
  padding: 0 20rpx;
  box-sizing: border-box;
  border-radius: 10rpx;
  background: #ffffff;
  border: 1rpx solid #e5e8d4;
  font-size: 25rpx;
  margin-bottom: 14rpx;
}

.off-loading {
  padding: 20rpx;
  text-align: center;
  font-size: 24rpx;
  color: #6b6653;
}

.off-ing-chips {
  white-space: nowrap;
  margin-bottom: 16rpx;
}

.off-ing-chip {
  display: inline-block;
  padding: 12rpx 22rpx;
  margin-right: 12rpx;
  border-radius: 10rpx;
  background: #ffffff;
  border: 1rpx solid #e5e8d4;
  font-size: 24rpx;
  color: #26261f;

  &.active {
    background: #1e3a2f;
    border-color: #1e3a2f;
    color: #f3eddd;
    font-weight: 700;
  }
}

.off-box {
  background: #ffffff;
  border: 1rpx solid #e5e8d4;
  border-radius: 12rpx;
  padding: 18rpx;
  margin-bottom: 14rpx;
}

.off-box-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 14rpx;
}

.off-box-label {
  font-size: 24rpx;
  font-weight: 700;
  color: #26261f;
}

.off-unit-tabs {
  display: flex;
  gap: 8rpx;
  background: #f6f3eb;
  padding: 4rpx;
  border-radius: 8rpx;
}

.off-unit-tab {
  padding: 6rpx 16rpx;
  border-radius: 6rpx;
  font-size: 22rpx;
  color: #6b6653;

  &.active {
    background: #1e3a2f;
    color: #f3eddd;
    font-weight: 700;
  }
}

.off-unit-fixed {
  font-size: 22rpx;
  color: #1e3a2f;
  font-weight: 600;
}

.off-link {
  font-size: 22rpx;
  color: #1e3a2f;
  text-decoration: underline;
  font-weight: 600;
}

.off-input-row {
  display: flex;
  align-items: center;
  gap: 12rpx;
  padding: 12rpx 18rpx;
  border-radius: 10rpx;
  background: #f6f3eb;
}

.off-currency {
  font-size: 30rpx;
  font-weight: 700;
  color: #6b6653;
}

.off-big-input {
  flex: 1;
  font-size: 34rpx;
  font-weight: 800;
  color: #26261f;

  &.amount {
    color: #7a5c28;
  }
}

.off-input-unit {
  font-size: 24rpx;
  color: #6b6653;
  font-weight: 600;
}

.off-sku-list {
  display: flex;
  flex-wrap: wrap;
  gap: 10rpx;
  margin-top: 10rpx;
}

.off-sku-chip {
  padding: 10rpx 16rpx;
  border-radius: 8rpx;
  background: #f6f3eb;
  font-size: 22rpx;
  color: #26261f;

  &.active {
    background: #1e3a2f;
    color: #f3eddd;
    font-weight: 700;
  }
}

.off-mode-switch {
  margin-bottom: 14rpx;
  padding: 10rpx 14rpx;
  text-align: center;
  font-size: 22rpx;
  color: #1e3a2f;
  background: #eef2e4;
  border-radius: 8rpx;
  font-weight: 600;
}

.off-preview {
  display: flex;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8rpx;
  padding: 14rpx 18rpx;
  margin-bottom: 18rpx;
  border-radius: 10rpx;
  background: #f6efe0;
  color: #7a5c28;
  font-size: 22rpx;
  font-weight: 600;
}

.off-sheet-actions {
  display: flex;
  gap: 16rpx;

  button {
    flex: 1;
  }
}
</style>
