<template>
  <view class="page">
    <view v-if="loading" class="state">
      <text>正在准备盘点…</text>
    </view>

    <view v-else-if="error" class="state">
      <text class="state-title">盘点没开起来</text>
      <text class="state-hint">{{ error }}</text>
      <button class="btn primary" @tap="bootstrap">重试</button>
    </view>

    <view v-else-if="lines.length === 0" class="state">
      <text class="state-title">没有可盘点的原料</text>
      <text class="state-hint">
        这张盘点单是空的。重新开一张试试；如果还是空，说明库存里还没有原料。
      </text>
      <button class="btn primary" @tap="restart">重新开单</button>
      <button class="btn ghost" @tap="onCancel">取消这张草稿</button>
    </view>

    <template v-else>
      <view class="top">
        <view class="top-line">
          <view class="progress-group">
            <text class="progress-text">在用已盘 {{ activeCountedLines }} / {{ activeLinesCount }}</text>
            <text v-if="activeLinesCount !== countableLines.length" class="progress-sub">
              全部 {{ countedLines }} / {{ countableLines.length }}
            </text>
            <text v-if="noStorageLinesCount > 0" class="progress-sub">
              · 无需入库 {{ noStorageLinesCount }}
            </text>
          </view>
          <text class="cancel" @tap="onCancel">取消盘点</text>
        </view>
        <view class="bar">
          <view class="bar-fill" :style="{ width: progressPercent + '%' }" />
        </view>
      </view>

      <!-- 第一层：大类主标签（下划线样式，与下方筛选胶囊明确区分） -->
      <view class="type-tabs">
        <view
          v-for="item in typeFilters"
          :key="item.value"
          class="type-tab"
          :class="{ active: typeFilter === item.value }"
          @tap="typeFilter = item.value"
        >
          <text class="type-tab-text">{{ item.label }}</text>
          <view v-if="typeFilter === item.value" class="type-tab-bar" />
        </view>
      </view>

      <view class="toolbar">
        <view class="search-box">
          <input
            v-model="keyword"
            class="search-input"
            placeholder="搜原料 / 品牌 / 规格"
            confirm-type="search"
          />
          <text
            v-if="keyword"
            class="search-clear"
            @tap="keyword = ''"
          >
            ×
          </text>
        </view>

        <view class="filter-panel">
          <view class="filter-row">
            <text class="filter-label">进度</text>
            <view
              class="seg-control"
              :class="{ disabled: scopeFilter === 'NO_STORAGE' }"
            >
              <view
                v-for="item in filters"
                :key="item.value"
                class="seg-item"
                :class="{
                  active: scopeFilter !== 'NO_STORAGE' && filter === item.value,
                }"
                @tap="scopeFilter !== 'NO_STORAGE' && (filter = item.value)"
              >
                {{ item.label }}
              </view>
            </view>
            <text class="filter-count">共 {{ visibleLines.length }} 项</text>
          </view>

          <view class="filter-row">
            <text class="filter-label">范围</text>
            <scroll-view scroll-x class="scope-scroll" show-scrollbar="false">
              <view class="scope-group">
                <view
                  v-for="item in scopeFilters"
                  :key="item.value"
                  class="scope-pill"
                  :class="{
                    active: scopeFilter === item.value,
                    warm: item.value === 'NO_STORAGE',
                  }"
                  @tap="scopeFilter = item.value"
                >
                  {{ item.label }}{{ item.value === 'NO_STORAGE' && noStorageLinesCount > 0 ? ' ' + noStorageLinesCount : '' }}
                </view>
              </view>
            </scroll-view>
          </view>
        </view>
      </view>

      <scroll-view :scroll-y="!retailFillSheet.visible && !labelPrintSheet.visible" class="list">
        <view
          v-for="line in visibleLines"
          :key="line.id"
          class="row"
          :class="{
            done: line.inventoryTracked && isLineConfirmed(line),
            pending: line.inventoryTracked && isLinePending(line),
            untracked: !line.inventoryTracked,
          }"
        >
          <!-- 第一层：认货区 -->
          <view class="card-head">
            <view class="row-head">
              <text class="name">{{ line.ingredientName }}</text>
              <view class="head-right">
                <text
                  v-if="line.inventoryTracked && portionCount(line) > 1"
                  class="line-total"
                >
                  合计 {{ fmt(lineTotal(line)) }} {{ line.stockUnitLabel }}
                </text>
                <text v-if="!line.inventoryTracked" class="state-badge no-storage">
                  无需入库
                </text>
                <text v-else-if="isLineConfirmed(line)" class="state-badge done">
                  ✓ 已盘
                </text>
                <text v-else-if="isLinePending(line)" class="state-badge pending">
                  待确认
                </text>
                <text v-else class="state-badge todo">
                  未盘
                </text>
              </view>
            </view>

            <view v-if="line.inventoryTracked" class="stock-meta-row">
              <text class="stock-meta-label">当前库存</text>
              <text
                class="stock-meta-value"
                :class="{
                  negative: Number(line.currentStock || 0) < 0,
                  zero: Number(line.currentStock || 0) === 0,
                }"
              >
                {{ fmt(line.currentStock) }} {{ line.stockUnitLabel }}
              </text>
            </view>

            <view
              v-if="line.ingredientType !== 'FOOD' && !hasMultiSkuPortions(line)"
              class="spec-line"
            >
              <text v-if="headBrand(line)" class="spec-brand">
                {{ headBrand(line) }} ·
              </text>
              <text class="spec-text">{{ headSpec(line) }}</text>
            </view>

            <!-- 普通员工只读状态小标签 -->
            <view v-if="!isAdmin" class="staff-tags">
              <text
                class="staff-tag"
                :class="{ on: line.procurementEnabled }"
              >
                {{ line.procurementEnabled ? '用于生产' : '未用于生产' }}
              </text>
              <text
                v-if="line.ingredientType === 'FOOD' && !line.inventoryTracked"
                class="no-storage-tag"
              >
                无需入库
              </text>
              <text
                v-if="line.ingredientType === 'SUPPLEMENT' && line.supplementRetailEnabled"
                class="retail-tag"
              >
                商城在售
              </text>
            </view>
          </view>

          <!-- 第二层：录入区 -->
          <view class="card-body">
            <view v-if="!line.inventoryTracked" class="no-storage-body">
              <text class="no-storage-hint">
                当日采买不入库，无需盘点（采买不入账、生产不扣库）
              </text>
            </view>

            <template v-else-if="line.portions && line.portions.length > 0">
              <view
                v-for="(portion, index) in line.portions"
                :key="portion.id"
                class="portion-block"
                :class="{ multi: line.portions.length > 1 }"
              >
                <view v-if="line.portions.length > 1" class="portion-meta">
                  <view class="portion-meta-left">
                    <text class="loc-no">第 {{ index + 1 }} 处</text>
                    <text
                      class="loc-text"
                      :class="{ empty: !portion.locationLabel }"
                      @tap="setLocation(portion, index)"
                    >
                      {{ portion.locationLabel || '点击设置位置（可选）' }}
                    </text>
                  </view>
                  <view class="portion-meta-actions">
                    <text
                      v-if="hasMultiSkuPortions(line)"
                      class="portion-action-add"
                      @tap.stop="addPortion(line, portion)"
                    >
                      + 加一处
                    </text>
                    <text
                      v-if="canRemovePortion(line, portion)"
                      class="portion-delete"
                      :class="{
                        empty: !hasPortionValue(portion),
                        busy: removingIds.has(portion.id),
                      }"
                      @tap.stop="removePortion(line, portion)"
                    >
                      {{ removingIds.has(portion.id) ? '删除中' : '删除' }}
                    </text>
                  </view>
                </view>

                <view v-if="hasMultiSkuPortions(line)" class="portion-sku-line">
                  <text v-if="brandOf(line, portion)" class="spec-brand">
                    {{ brandOf(line, portion) }} ·
                  </text>
                  <text class="spec-text">{{ portionSkuSummary(line, portion) }}</text>
                </view>

                <view class="portion-input-row">
                  <input
                    class="input"
                    :class="{
                      confirmed: isPortionConfirmed(portion),
                      pending: isPortionPending(portion),
                    }"
                    type="digit"
                    :value="values[portion.id] || ''"
                    confirm-type="next"
                    placeholder="输入实称数量"
                    @input="onPortionInput(portion, $event)"
                    @confirm="confirmPortion(portion)"
                  />
                  <text class="unit-inline">{{ line.stockUnitLabel }}</text>
                  <button
                    v-if="isPortionPending(portion)"
                    class="confirm-btn"
                    :disabled="confirmingIds.has(portion.id)"
                    @tap.stop="confirmPortion(portion)"
                  >
                    {{ confirmingIds.has(portion.id) ? '保存中' : '确认' }}
                  </button>
                  <button
                    v-else-if="isPortionConfirmed(portion)"
                    class="confirmed-btn"
                    :disabled="confirmingIds.has(portion.id)"
                    @tap.stop="confirmPortion(portion)"
                  >
                    ✓ 已确认
                  </button>
                  <view v-else class="confirm-placeholder">
                    填数后确认
                  </view>
                </view>
              </view>

              <view class="portion-footer">
                <text
                  class="add-location-btn"
                  @tap.stop="addPortion(line, line.portions[line.portions.length - 1])"
                >
                  + 新增存放处
                </text>
                <view class="portion-footer-right">
                  <text v-if="line.portions.length > 1" class="portion-count-hint">
                    共 {{ line.portions.length }} 处
                  </text>
                  <view
                    v-if="canPrintLabel(line)"
                    class="print-label-btn"
                    @tap.stop="openLabelPrintSheet(line)"
                  >
                    <text class="print-label-btn-text">打印标签</text>
                  </view>
                </view>
              </view>
            </template>

            <template v-else>
              <view class="portion-block">
                <view class="portion-input-row">
                  <input
                    class="input"
                    :class="{
                      confirmed: isLineConfirmed(line),
                      pending: isLinePending(line),
                    }"
                    type="digit"
                    :value="lineValues[line.id] || ''"
                    confirm-type="next"
                    placeholder="输入实称数量"
                    @input="onLineInput(line, $event)"
                    @confirm="confirmLine(line)"
                  />
                  <text class="unit-inline">{{ line.stockUnitLabel }}</text>
                  <button
                    v-if="isLinePending(line)"
                    class="confirm-btn"
                    :disabled="confirmingIds.has(line.id)"
                    @tap.stop="confirmLine(line)"
                  >
                    {{ confirmingIds.has(line.id) ? '保存中' : '确认' }}
                  </button>
                  <button
                    v-else-if="isLineConfirmed(line)"
                    class="confirmed-btn"
                    :disabled="confirmingIds.has(line.id)"
                    @tap.stop="confirmLine(line)"
                  >
                    ✓ 已确认
                  </button>
                  <view v-else class="confirm-placeholder">
                    填数后确认
                  </view>
                </view>
              </view>

              <view class="portion-footer">
                <text class="add-location-btn" @tap.stop="addPortion(line)">
                  + 新增存放处
                </text>
                <view class="portion-footer-right">
                  <view
                    v-if="canPrintLabel(line)"
                    class="print-label-btn"
                    @tap.stop="openLabelPrintSheet(line)"
                  >
                    <text class="print-label-btn-text">打印标签</text>
                  </view>
                </view>
              </view>
            </template>
          </view>

          <!-- 第三层：管理员底部开关条 -->
          <view v-if="isAdmin" class="card-admin-footer">
            <view
              class="admin-toggle"
              :class="{
                on: line.procurementEnabled,
                busy: togglingIds.has(line.ingredientId),
              }"
              @tap.stop="onToggleProcurement(line)"
            >
              <text class="admin-toggle-text">
                {{ line.procurementEnabled ? '用于生产' : '未用于生产' }}
              </text>
              <view class="switch-track">
                <view class="switch-thumb" />
              </view>
            </view>

            <view
              v-if="line.ingredientType === 'SUPPLEMENT'"
              class="admin-toggle retail"
              :class="{
                'retail-on': line.supplementRetailEnabled,
                unsupported:
                  !line.supplementRetailEnabled &&
                  line.retailReadyStatus === 'UNSUPPORTED',
                busy: retailTogglingIds.has(line.ingredientId),
              }"
              @tap.stop="onToggleRetail(line)"
            >
              <text class="admin-toggle-text">
                {{ retailToggleLabel(line) }}
              </text>
              <view class="switch-track">
                <view class="switch-thumb" />
              </view>
            </view>
            <view
              v-else-if="line.ingredientType === 'FOOD'"
              class="admin-toggle storage"
              :class="{
                on: line.inventoryTracked,
                'no-storage': !line.inventoryTracked,
                busy: storageTogglingIds.has(line.ingredientId),
              }"
              @tap.stop="onToggleInventoryTracked(line)"
            >
              <text class="admin-toggle-text">
                {{ line.inventoryTracked ? '需入库' : '无需入库' }}
              </text>
              <view class="switch-track">
                <view class="switch-thumb" />
              </view>
            </view>
            <text v-else class="non-retail-hint">包材统一记库存</text>
          </view>
        </view>

        <view v-if="visibleLines.length === 0" class="state soft">
          <text>{{ keyword ? '没搜到' : '这个筛选下没有原料' }}</text>
        </view>
      </scroll-view>

      <view v-if="saving || savedAt || pendingLinesCount > 0" class="autosave">
        <text v-if="saving">保存中…</text>
        <text v-else-if="pendingLinesCount > 0" class="autosave-pending">
          有 {{ pendingLinesCount }} 项待点「确认」{{ savedAt ? ` · 已自动保存 ${savedAt}` : '' }}
        </text>
        <text v-else>已自动保存 {{ savedAt }}</text>
      </view>
      <view class="bottom">
        <button class="btn primary" :loading="saving" @tap="onNext">
          下一步（核对）
        </button>
      </view>
    </template>

    <!-- 商城上架缺资料补录底栏 -->
    <view
      v-if="retailFillSheet.visible"
      class="sheet-mask"
      @tap="closeRetailFillSheet"
    >
      <view class="sheet-card" @tap.stop>
        <view class="sheet-head">
          <view class="sheet-title-group">
            <text class="sheet-title">补齐上架资料 · {{ retailFillSheet.ingredientName }}</text>
            <text class="sheet-subtitle">补齐下面缺失项即可直接上架，系统已预填参考值</text>
          </view>
          <text class="sheet-close" @tap="closeRetailFillSheet">×</text>
        </view>

        <view class="sheet-fields">
          <view v-if="retailFillSheet.missing.pricePerPurchaseUnit" class="sheet-field">
            <text class="sheet-label">
              进货价（元 / {{ retailFillSheet.purchaseUnit }}）
              <text class="sheet-req">*</text>
            </text>
            <input
              v-model="retailFillSheet.price"
              class="sheet-input"
              type="digit"
              placeholder="请输入大于 0 的进货价，例如 68"
              cursor-spacing="24"
            />
          </view>

          <view v-if="retailFillSheet.missing.physicalForm" class="sheet-field">
            <text class="sheet-label">
              物理形态
              <text class="sheet-req">*</text>
              <text class="sheet-tip">（液体补剂暂不支持分装）</text>
            </text>
            <view class="form-picker">
              <view
                v-for="opt in physicalFormOptions"
                :key="opt.value"
                class="form-pill"
                :class="{ active: retailFillSheet.physicalForm === opt.value }"
                @tap="retailFillSheet.physicalForm = opt.value"
              >
                {{ opt.label }}
              </view>
            </view>
          </view>

          <view v-if="retailFillSheet.missing.shelfLifeMonths" class="sheet-field">
            <text class="sheet-label">
              原厂保质期（月）
              <text class="sheet-req">*</text>
              <text v-if="retailFillSheet.suggestedShelfLifeMonths" class="sheet-tip">
                （已按品牌预填建议）
              </text>
            </text>
            <input
              v-model="retailFillSheet.shelfLifeMonths"
              class="sheet-input"
              type="number"
              placeholder="例如 24"
              cursor-spacing="24"
            />
          </view>

          <view class="sheet-note">
            储存条件若空白，将自动补齐默认值「避光、密封、阴凉干燥处保存」。
          </view>
        </view>

        <view class="sheet-actions">
          <button
            class="sheet-btn ghost"
            :disabled="retailFillSheet.submitting"
            @tap="closeRetailFillSheet"
          >
            先不上架
          </button>
          <button
            class="sheet-btn primary"
            :loading="retailFillSheet.submitting"
            :disabled="retailFillSheet.submitting"
            @tap="submitRetailFillSheet"
          >
            保存并上架
          </button>
        </view>
      </view>
    </view>

    <!-- 原料 40×60mm 竖版标签打印抽屉 -->
    <view
      v-if="labelPrintSheet.visible"
      class="sheet-mask"
      @tap="closeLabelPrintSheet"
    >
      <view class="sheet-card" @tap.stop>
        <view class="sheet-head">
          <view class="sheet-title-group">
            <text class="sheet-title">打印标签 · {{ labelPrintSheet.ingredientName }}</text>
            <text class="sheet-subtitle">
              {{ labelPrintSheet.ingredientType === 'FOOD' ? '40×60mm 竖版 · 食材仅印原料名称' : '40×60mm 竖版 · 补剂瓶身找货贴' }}
            </text>
          </view>
          <text class="sheet-close" @tap="closeLabelPrintSheet">×</text>
        </view>

        <!-- 蓝牙打印机状态行（与补剂标签共用 40×60mm 全店小标签机） -->
        <view class="printer-bar">
          <view class="printer-bar-info">
            <view class="printer-bar-top">
              <text
                class="printer-dot"
                :class="{
                  connected: isPrinterConnected,
                  connecting: isAutoConnecting,
                }"
              ></text>
              <text
                class="printer-bar-name"
                :class="{ connected: isPrinterConnected }"
              >
                {{ printerDisplayText }}
              </text>
            </view>
            <text v-if="boundPrinter" class="printer-bar-sub">
              40×60mm 共用 · {{ boundPrinter.bluetoothName }}
            </text>
            <text v-else class="printer-bar-sub">
              尚未绑定 40×60mm 小标签机（全店共享）
            </text>
          </view>
          <view class="printer-bar-actions">
            <button
              v-if="boundPrinter && !isPrinterConnected"
              class="printer-mini-btn"
              :disabled="labelPrintSheet.printing"
              @tap="reconnectBoundPrinter"
            >
              重连
            </button>
            <button
              v-if="boundPrinter"
              class="printer-mini-btn"
              :disabled="labelPrintSheet.printing"
              @tap="openRenameModal"
            >
              改名
            </button>
            <button
              class="printer-connect-btn"
              :disabled="labelPrintSheet.printing"
              @tap="handleConnectPrinter"
            >
              {{ boundPrinter ? '切换' : '绑定打印机' }}
            </button>
          </view>
        </view>

        <view v-if="showPrinterList" class="printer-picker">
          <view class="printer-picker-head">
            <text class="printer-picker-title">选择要绑定到「40×60mm 小标签」的打印机</text>
            <text class="printer-picker-close" @tap="showPrinterList = false">关闭</text>
          </view>
          <view
            v-for="(printer, pIdx) in availablePrinters"
            :key="printer.name || pIdx"
            class="printer-option"
            @tap="selectPrinter(printer)"
          >
            <view class="printer-option-main">
              <view class="printer-option-top">
                <text class="printer-option-name">{{ printer.displayName || printer.name }}</text>
                <text
                  v-if="printer.badgeText"
                  class="printer-slot-badge"
                  :class="{ warn: printer.isOtherSlot }"
                >
                  {{ printer.badgeText }}
                </text>
              </view>
              <text class="printer-option-sub">蓝牙编号：{{ printer.name }}</text>
            </view>
            <view class="printer-option-actions">
              <button
                class="printer-option-rename-btn"
                @tap.stop="openRenameForPrinter(printer)"
              >
                {{ printer.hasCustomAlias ? '改名' : '命名' }}
              </button>
              <text class="printer-option-go">
                {{ printer.isCurrentSlot && isPrinterConnected ? '已连接' : '绑定 →' }}
              </text>
            </view>
          </view>
        </view>

        <!-- 实时标签预览 -->
        <view class="label-preview-box">
          <view v-if="labelPrintSheet.loading" class="label-preview-state">
            <text>正在生成标签预览…</text>
          </view>
          <view v-else-if="labelPrintSheet.error" class="label-preview-state">
            <text class="label-preview-err">{{ labelPrintSheet.error }}</text>
            <button class="retry-preview-btn" @tap="refreshLabelPreview">重新生成</button>
          </view>
          <image
            v-else-if="labelPrintSheet.previewSrc"
            class="label-preview-img"
            :src="labelPrintSheet.previewSrc"
            mode="aspectFit"
          />
        </view>

        <!-- 补剂专属：到期日（选填，留空打手写线） -->
        <view v-if="labelPrintSheet.ingredientType === 'SUPPLEMENT'" class="sheet-field">
          <text class="sheet-label">
            到期日
            <text class="sheet-tip">（选填，例如 2027-08；留空自动打手写横线）</text>
          </text>
          <input
            v-model="labelPrintSheet.expiryDate"
            class="sheet-input"
            type="text"
            maxlength="30"
            placeholder="例如 2027-08-31 或留空"
            cursor-spacing="24"
            @input="onLabelExpiryInput"
          />
        </view>

        <!-- 份数选择 -->
        <view class="copies-row">
          <text class="sheet-label">打印份数</text>
          <view class="copies-stepper">
            <view
              class="step-btn"
              :class="{ disabled: labelPrintSheet.copies <= 1 }"
              @tap="changeLabelCopies(-1)"
            >
              −
            </view>
            <text class="copies-val">{{ labelPrintSheet.copies }} 张</text>
            <view
              class="step-btn"
              :class="{ disabled: labelPrintSheet.copies >= 10 }"
              @tap="changeLabelCopies(1)"
            >
              +
            </view>
          </view>
        </view>

        <view class="sheet-actions">
          <button
            class="sheet-btn ghost"
            :disabled="labelPrintSheet.printing"
            @tap="closeLabelPrintSheet"
          >
            关闭
          </button>
          <button
            class="sheet-btn primary"
            :loading="labelPrintSheet.printing"
            :disabled="labelPrintSheet.printing || labelPrintSheet.loading"
            @tap="handlePrintIngredientLabel"
          >
            {{ labelPrintSheet.printing ? '打印中…' : '一键打印' }}
          </button>
        </view>
      </view>
    </view>

    <!-- 隐藏画布：精臣蓝牙 SDK 渲染 40×60mm 标签图必用 -->
    <canvas
      canvas-id="stocktakeLabelCanvas"
      :style="{
        width: '320px',
        height: '480px',
        position: 'fixed',
        left: '-9999px',
        top: '0',
      }"
    />

    <!-- 打印机自定义命名弹窗（全店同步，支持列表内任意机器逐台命名/改名） -->
    <view v-if="showRenameModal" class="rename-modal-mask" @tap="closeRenameModal">
      <view class="rename-modal-card" @tap.stop>
        <view class="rename-modal-title">{{ renameModalTitle }}</view>
        <text class="rename-modal-sub">
          蓝牙编号：{{ renameTargetBluetoothName || boundPrinter?.bluetoothName || printerName || '—' }}（修改后全店手机自动同步）
        </text>
        <input
          v-model="renameDraft"
          class="rename-modal-input"
          type="text"
          maxlength="30"
          placeholder="如：分装区-补剂盘点小标签 / 生产区-鲜食大标签"
        />
        <view class="rename-modal-actions">
          <button
            v-if="isRenamingCurrentBoundPrinter"
            class="rename-unbind-btn"
            :disabled="savingAlias"
            @tap="handleUnbindPrinter"
          >
            解除绑定
          </button>
          <view class="rename-right-btns">
            <button class="rename-cancel-btn" :disabled="savingAlias" @tap="closeRenameModal">
              取消
            </button>
            <button class="rename-save-btn" :disabled="savingAlias" @tap="savePrinterAlias">
              {{ savingAlias ? '保存中…' : '保存' }}
            </button>
          </view>
        </view>
      </view>
    </view>
  </view>
</template>

<script setup lang="ts">
import { computed, getCurrentInstance, ref } from 'vue';
import { onHide, onLoad, onUnload } from '@dcloudio/uni-app';
import { getStoredUser } from '../../utils/account';
import jcPrinter from './utils/jcing-printer';
import {
  buildCrossSlotRebindWarning,
  buildSlotConnectGuideText,
  clearStoreLabelPrinterSlot,
  decorateScannedPrinters,
  fetchStoreLabelPrinters,
  formatPrinterDisplayName,
  getCachedStoreLabelPrinters,
  isSameBluetoothName,
  LABEL_PRINTER_SLOT_META,
  saveStoreLabelPrinterAlias,
  saveStoreLabelPrinterSlot,
  type LabelPrintersConfig,
  type ScannedPrinterDisplayItem,
} from '../../utils/store-label-printers';
import {
  createStocktakeSaveQueue,
  type StocktakeSaveBatch,
} from './utils/stocktake-save-queue';
import {
  classifyLabelPrintError,
  describeLabelLoadError,
  describeLabelPrintFailure,
} from '../../utils/supplement-label-print';
import {
  cancelStocktake,
  getIngredientLabelImage,
  getStocktakeDraft,
  previewStocktake,
  saveStocktakeLines,
  startStocktake,
  toggleIngredientInventoryTracked,
  toggleIngredientProcurementEnabled,
  toggleIngredientRetailEnabled,
  type InventoryStocktakePortion,
  type StocktakeDraftItem,
} from './api/inventory';

type RetailReadyStatus = 'ON' | 'READY' | 'MISSING_FIELDS' | 'UNSUPPORTED';

type DraftLine = {
  id: string;
  ingredientId: string;
  ingredientName: string;
  ingredientType?: string | null;
  stockUnitLabel: string;
  brand?: string | null;
  productModel?: string | null;
  purchaseChannel?: string | null;
  procurementEnabled?: boolean;
  inventoryTracked: boolean;
  supplementRetailEnabled?: boolean;
  retailReadyStatus?: RetailReadyStatus | null;
  hasPurchaseSpec?: boolean;
  equivalenceGroupId?: string | null;
  equivalenceGroupName?: string | null;
  currentStock: number;
  countedQuantityG: number | null;
  confirmedAt?: string | null;
  isConfirmed?: boolean;
  portions: InventoryStocktakePortion[];
};

const scopeFilters = [
  { value: 'ALL', label: '全部' },
  { value: 'ACTIVE', label: '生产与在售' },
  { value: 'INACTIVE', label: '未启用' },
  { value: 'NO_STORAGE', label: '无需入库' },
] as const;

const filters = [
  { value: 'ALL', label: '全部' },
  { value: 'TODO', label: '未盘' },
  { value: 'DONE', label: '已盘' },
] as const;

const typeFilters = [
  { value: 'ALL', label: '全部' },
  { value: 'FOOD', label: '食材' },
  { value: 'SUPPLEMENT', label: '补剂' },
  { value: 'PACKAGING', label: '包材' },
] as const;

const physicalFormOptions = [
  { value: 'POWDER' as const, label: '粉剂' },
  { value: 'TABLET' as const, label: '片剂' },
  { value: 'CAPSULE' as const, label: '胶囊' },
];

const loading = ref(true);
const error = ref('');
const saving = ref(false);
const savedAt = ref('');
const stocktakeId = ref('');
const stocktakeType = ref<'OPENING' | 'ROUTINE'>('ROUTINE');
const lines = ref<DraftLine[]>([]);
const values = ref<Record<string, string>>({});
const lineValues = ref<Record<string, string>>({});
const keyword = ref('');
const isAdmin = getStoredUser()?.role === 'ADMIN';
const scopeFilter = ref<(typeof scopeFilters)[number]['value']>('ALL');
const filter = ref<(typeof filters)[number]['value']>('ALL');
const typeFilter = ref<(typeof typeFilters)[number]['value']>('ALL');
const togglingIds = ref(new Set<string>());
const storageTogglingIds = ref(new Set<string>());
const retailTogglingIds = ref(new Set<string>());
const removingIds = ref(new Set<string>());
const confirmedPortions = ref(new Set<string>());
const confirmedLines = ref(new Set<string>());
const confirmingIds = ref(new Set<string>());

const LABEL_CANVAS_ID = 'stocktakeLabelCanvas';
const componentProxy = ref<any>(null);
const currentInstance = getCurrentInstance();
if (currentInstance) {
  componentProxy.value = currentInstance.proxy;
}

const PRINTER_SLOT = 'small_40x60' as const;
const storePrintersConfig = ref<LabelPrintersConfig>(getCachedStoreLabelPrinters());
const printerName = ref('');
const isPrinterConnected = ref(false);
const isAutoConnecting = ref(false);
const availablePrinters = ref<ScannedPrinterDisplayItem[]>([]);
const showPrinterList = ref(false);
const showRenameModal = ref(false);
const renameTargetBluetoothName = ref('');
const renameDraft = ref('');
const savingAlias = ref(false);
let stopDisconnectWatch: (() => void) | null = null;
let labelPreviewTimer: ReturnType<typeof setTimeout> | null = null;
let labelFetchSeq = 0;

const boundPrinter = computed(() => storePrintersConfig.value[PRINTER_SLOT]);
const isRenamingCurrentBoundPrinter = computed(
  () =>
    Boolean(boundPrinter.value) &&
    isSameBluetoothName(
      boundPrinter.value?.bluetoothName,
      renameTargetBluetoothName.value || boundPrinter.value?.bluetoothName,
    ),
);
const renameModalTitle = computed(() =>
  isRenamingCurrentBoundPrinter.value
    ? '命名「分装区小标签机」'
    : '命名标签打印机',
);
const printerDisplayText = computed(() => {
  if (isPrinterConnected.value) {
    const alias =
      boundPrinter.value?.alias ||
      formatPrinterDisplayName(printerName.value, storePrintersConfig.value) ||
      '已连接';
    return `${alias}（已连接）`;
  }
  if (isAutoConnecting.value && boundPrinter.value) {
    return `${boundPrinter.value.alias}（连接中…）`;
  }
  if (boundPrinter.value) {
    return `${boundPrinter.value.alias}（未连接）`;
  }
  return '未绑定小标签机';
});

const labelPrintSheet = ref<{
  visible: boolean;
  loading: boolean;
  printing: boolean;
  error: string;
  ingredientId: string;
  ingredientName: string;
  ingredientType: 'SUPPLEMENT' | 'FOOD';
  expiryDate: string;
  loadedExpiryDate: string;
  copies: number;
  imageBase64: string;
  previewSrc: string;
}>({
  visible: false,
  loading: false,
  printing: false,
  error: '',
  ingredientId: '',
  ingredientName: '',
  ingredientType: 'SUPPLEMENT',
  expiryDate: '',
  loadedExpiryDate: '',
  copies: 1,
  imageBase64: '',
  previewSrc: '',
});

const retailFillSheet = ref<{
  visible: boolean;
  submitting: boolean;
  line: DraftLine | null;
  ingredientName: string;
  purchaseUnit: string;
  missing: {
    pricePerPurchaseUnit: boolean;
    physicalForm: boolean;
    shelfLifeMonths: boolean;
  };
  price: string;
  physicalForm: 'POWDER' | 'TABLET' | 'CAPSULE' | '';
  shelfLifeMonths: string;
  suggestedShelfLifeMonths: number | null;
}>({
  visible: false,
  submitting: false,
  line: null,
  ingredientName: '',
  purchaseUnit: '瓶',
  missing: {
    pricePerPurchaseUnit: false,
    physicalForm: false,
    shelfLifeMonths: false,
  },
  price: '',
  physicalForm: '',
  shelfLifeMonths: '',
  suggestedShelfLifeMonths: null,
});

let saveTimer: ReturnType<typeof setTimeout> | null = null;
/** 只把改动过的点按项版本号发上去，避免自动保存和点「确认」互相覆盖。 */
const saveQueue = createStocktakeSaveQueue();
const dirtyPortions = saveQueue.dirtyPortions;
const dirtyLines = saveQueue.dirtyLines;
const pendingConfirmPortions = saveQueue.pendingConfirmPortions;
const pendingConfirmLines = saveQueue.pendingConfirmLines;

const isOpening = computed(() => stocktakeType.value === 'OPENING');

const fmt = (value: number | null | undefined) => {
  if (value === null || value === undefined) return '—';
  const number = Number(value);
  return Number.isInteger(number) ? String(number) : number.toFixed(1);
};

const hasPortionValue = (portion: InventoryStocktakePortion) =>
  (values.value[portion.id] || '').trim() !== '';

const isPortionConfirmed = (portion: InventoryStocktakePortion) =>
  hasPortionValue(portion) && confirmedPortions.value.has(portion.id);

const isPortionPending = (portion: InventoryStocktakePortion) =>
  hasPortionValue(portion) && !confirmedPortions.value.has(portion.id);

const hasLineValue = (line: DraftLine) => {
  if (line.portions && line.portions.length > 0) {
    return line.portions.some((portion) => hasPortionValue(portion));
  }
  return (lineValues.value[line.id] || '').trim() !== '';
};

const isLineConfirmed = (line: DraftLine) => {
  if (line.portions && line.portions.length > 0) {
    const filled = line.portions.filter((portion) => hasPortionValue(portion));
    return (
      filled.length > 0 &&
      filled.every((portion) => confirmedPortions.value.has(portion.id))
    );
  }
  return (
    (lineValues.value[line.id] || '').trim() !== '' &&
    confirmedLines.value.has(line.id)
  );
};

const isLinePending = (line: DraftLine) => {
  if (line.portions && line.portions.length > 0) {
    return line.portions.some((portion) => isPortionPending(portion));
  }
  return (
    (lineValues.value[line.id] || '').trim() !== '' &&
    !confirmedLines.value.has(line.id)
  );
};

const isLineCounted = (line: DraftLine) => isLineConfirmed(line);

const countableLines = computed(() =>
  lines.value.filter((line) => line.inventoryTracked !== false),
);

const noStorageLinesCount = computed(
  () => lines.value.filter((line) => line.inventoryTracked === false).length,
);

const pendingLinesCount = computed(
  () => countableLines.value.filter((line) => isLinePending(line)).length,
);

const isLineActive = (line: DraftLine) =>
  Boolean(
    line.inventoryTracked !== false &&
      (line.procurementEnabled ||
        (line.ingredientType === 'SUPPLEMENT' && line.supplementRetailEnabled)),
  );

const activeLines = computed(() =>
  countableLines.value.filter((line) => isLineActive(line)),
);

const activeLinesCount = computed(() => activeLines.value.length);

const activeCountedLines = computed(
  () => activeLines.value.filter((line) => isLineCounted(line)).length,
);

const countedLines = computed(
  () => countableLines.value.filter((line) => isLineCounted(line)).length,
);

const progressPercent = computed(() => {
  if (activeLinesCount.value > 0) {
    return Math.round((activeCountedLines.value / activeLinesCount.value) * 100);
  }
  return countableLines.value.length
    ? Math.round((countedLines.value / countableLines.value.length) * 100)
    : 0;
});

const portionCount = (line: DraftLine) => (line.portions || []).length;

const brandOf = (
  line: DraftLine,
  portion?: InventoryStocktakePortion,
) => portion?.brand || line.brand || '';

const joinLabel = (...parts: Array<string | null | undefined>) =>
  parts.filter((part) => !!part && String(part).trim() !== '').join(' · ');

/** 补剂/包材没有商品层：显示规格 + 采购渠道。 */
const lineLabel = (line: DraftLine) => {
  const parts = joinLabel(line.productModel, line.purchaseChannel);
  return parts || '规格 / 渠道未填';
};

/** 食材按多个不同采购商品拆分时，每个商品在各自子块内展示完整商品名与渠道。 */
const hasMultiSkuPortions = (line: DraftLine) => {
  const skuKeys = new Set(
    (line.portions || [])
      .map((p) => p.procurementSkuId || p.procurementSkuName || '')
      .filter(Boolean),
  );
  return skuKeys.size > 1;
};

const headBrand = (line: DraftLine) => {
  const firstPortion = line.portions?.[0];
  return brandOf(line, firstPortion);
};

const headSpec = (line: DraftLine) => {
  const firstPortion = line.portions?.[0];
  if (firstPortion?.procurementSkuName) {
    return joinLabel(firstPortion.procurementSkuName, firstPortion.purchaseChannel);
  }
  return lineLabel(line);
};

const portionSkuSummary = (line: DraftLine, portion: InventoryStocktakePortion) => {
  if (portion.procurementSkuName) {
    return joinLabel(portion.procurementSkuName, portion.purchaseChannel);
  }
  return lineLabel(line);
};

const canRemovePortion = (
  line: DraftLine,
  portion: InventoryStocktakePortion,
) => {
  const targetKey = portion.procurementSkuId ?? '';
  const siblings = (line.portions || []).filter(
    (p) => (p.procurementSkuId ?? '') === targetKey,
  );
  return siblings.length > 1;
};

/** 补剂和食材开放 40×60mm 标签打印；包材不打印标签。 */
const canPrintLabel = (line: DraftLine) =>
  line.ingredientType === 'SUPPLEMENT' || line.ingredientType === 'FOOD';

const retailToggleLabel = (line: DraftLine) => {
  if (line.supplementRetailEnabled) return '商城在售';
  if (line.retailReadyStatus === 'UNSUPPORTED') return '不可分装';
  if (line.retailReadyStatus === 'MISSING_FIELDS') return '商城未售·缺资料';
  return '商城未售';
};

const lineTotal = (line: DraftLine) =>
  (line.portions || []).reduce(
    (sum, portion) => sum + Number(values.value[portion.id] || 0),
    0,
  );

const visibleLines = computed(() => {
  const term = keyword.value.trim().toLowerCase();
  return lines.value.filter((line) => {
    if (scopeFilter.value === 'NO_STORAGE') {
      if (line.inventoryTracked !== false) return false;
    } else if (scopeFilter.value === 'ACTIVE') {
      if (line.inventoryTracked === false || !isLineActive(line)) {
        return false;
      }
    } else if (scopeFilter.value === 'INACTIVE') {
      if (line.inventoryTracked === false || isLineActive(line)) {
        return false;
      }
    }
    if (typeFilter.value !== 'ALL' && line.ingredientType !== typeFilter.value) {
      return false;
    }
    if (scopeFilter.value !== 'NO_STORAGE') {
      if (filter.value === 'TODO') {
        if (line.inventoryTracked === false || isLineCounted(line)) return false;
      }
      if (filter.value === 'DONE') {
        if (line.inventoryTracked === false || !isLineCounted(line)) return false;
      }
    }
    if (!term) return true;
    const haystack = [
      line.ingredientName,
      line.brand || '',
      line.productModel || '',
      line.purchaseChannel || '',
    ]
      .concat(
        (line.portions || []).flatMap((p) => [
          p.procurementSkuName || '',
          p.brand || '',
          p.purchaseChannel || '',
        ]),
      )
      .join(' ')
      .toLowerCase();
    return haystack.includes(term);
  });
});

const hydrate = (draft: StocktakeDraftItem) => {
  if (!draft?.id) throw new Error('盘点单没有生成，请重试');
  stocktakeId.value = draft.id;
  stocktakeType.value = draft.type === 'OPENING' ? 'OPENING' : 'ROUTINE';
  lines.value = (draft.lines || []).map((line: any) => ({
    id: line.id,
    ingredientId: line.ingredientId,
    ingredientName: line.ingredientName,
    ingredientType: line.ingredientType,
    stockUnitLabel: line.stockUnitLabel,
    brand: line.brand,
    productModel: line.productModel,
    purchaseChannel: line.purchaseChannel,
    procurementEnabled: Boolean(line.procurementEnabled),
    inventoryTracked: line.inventoryTracked !== false,
    supplementRetailEnabled: Boolean(line.supplementRetailEnabled),
    retailReadyStatus: line.retailReadyStatus ?? null,
    hasPurchaseSpec: line.hasPurchaseSpec ?? true,
    equivalenceGroupId: line.equivalenceGroupId ?? null,
    equivalenceGroupName: line.equivalenceGroupName ?? null,
    currentStock: Number(line.currentStock ?? 0),
    countedQuantityG: line.countedQuantityG,
    confirmedAt: line.confirmedAt ?? null,
    isConfirmed: Boolean(line.isConfirmed || line.confirmedAt),
    portions: line.portions || [],
  }));

  const nextValues: Record<string, string> = {};
  const nextLineValues: Record<string, string> = {};
  const nextConfirmedPortions = new Set<string>();
  const nextConfirmedLines = new Set<string>();
  for (const line of lines.value) {
    if (line.portions.length === 0) {
      nextLineValues[line.id] =
        line.countedQuantityG === null ? '' : String(line.countedQuantityG);
      if (line.countedQuantityG !== null && (line.confirmedAt || line.isConfirmed)) {
        nextConfirmedLines.add(line.id);
      }
      continue;
    }
    for (const portion of line.portions) {
      nextValues[portion.id] =
        portion.countedQuantityG === null
          ? ''
          : String(portion.countedQuantityG);
      if (
        portion.countedQuantityG !== null &&
        (portion.confirmedAt || portion.isConfirmed)
      ) {
        nextConfirmedPortions.add(portion.id);
      }
    }
  }
  values.value = nextValues;
  lineValues.value = nextLineValues;
  confirmedPortions.value = nextConfirmedPortions;
  confirmedLines.value = nextConfirmedLines;
  confirmingIds.value = new Set<string>();
  saveQueue.reset();
};

const bootstrap = async () => {
  loading.value = true;
  error.value = '';
  try {
    const wantOpening = stocktakeType.value === 'OPENING';
    let current = await getStocktakeDraft();

    // 想要期初，却拿到一张"日常盘点"的空草稿：取消它，重新开期初单。
    if (wantOpening && current && current.type !== 'OPENING') {
      const hasCounted = (current.lines || []).some(
        (line: any) => line.countedQuantityG !== null,
      );
      if (!hasCounted) {
        try {
          await cancelStocktake(current.id);
        } catch {
          // 草稿可能已被取消
        }
        current = null;
      }
    }

    current = current || (await startStocktake(undefined, stocktakeType.value));
    if (current.lines?.length === 0 && current.id) {
      try {
        await cancelStocktake(current.id);
      } catch {
        // 草稿可能已被取消；继续尝试开新单
      }
      current = await startStocktake(undefined, stocktakeType.value);
    }
    hydrate(current);
  } catch (err: any) {
    error.value = err?.message || '加载失败，请重试';
  } finally {
    loading.value = false;
  }
};

onLoad((options: any) => {
  stocktakeType.value = options?.type === 'OPENING' ? 'OPENING' : 'ROUTINE';
  bootstrap();
});

onHide(() => {
  void flushSave();
});

onUnload(() => {
  if (labelPreviewTimer) {
    clearTimeout(labelPreviewTimer);
    labelPreviewTimer = null;
  }
  if (stopDisconnectWatch) {
    stopDisconnectWatch();
    stopDisconnectWatch = null;
  }
  // 退出盘点页面时自动释放蓝牙，避免占用全店小标签机
  jcPrinter.disconnect();
  isPrinterConnected.value = false;
  printerName.value = '';
  void flushSave();
});

const buildPortionPayload = (batch: StocktakeSaveBatch) => {
  const idSet = new Set(batch.portionIds);
  return lines.value.flatMap((line) =>
    (line.portions || [])
      .filter((portion) => idSet.has(portion.id))
      .map((portion) => {
        const text = (values.value[portion.id] || '').trim();
        return {
          id: portion.id,
          countedQuantityG: text === '' ? null : Number(text),
          confirmed:
            text !== '' && batch.portionConfirmed.has(portion.id)
              ? true
              : false,
        };
      }),
  );
};

const buildLinePayload = (batch: StocktakeSaveBatch) => {
  const idSet = new Set(batch.lineIds);
  return lines.value
    .filter((line) => (line.portions || []).length === 0 && idSet.has(line.id))
    .map((line) => {
      const text = (lineValues.value[line.id] || '').trim();
      return {
        ingredientId: line.ingredientId,
        countedQuantityG: text === '' ? null : Number(text),
        confirmed:
          text !== '' && batch.lineConfirmed.has(line.id)
            ? true
            : false,
      };
    });
};

const tooBigNumber = () =>
  Object.values(values.value).some(
    (text) => text.trim() !== '' && !Number.isFinite(Number(text)),
  ) ||
  Object.values(lineValues.value).some(
    (text) => text.trim() !== '' && !Number.isFinite(Number(text)),
  );

const saveNow = async (): Promise<boolean> => {
  if (!stocktakeId.value) return true;
  if (tooBigNumber()) {
    uni.showToast({ title: '数量只能填数字', icon: 'none' });
    return false;
  }

  return saveQueue.flush(async (batch) => {
    if (!stocktakeId.value) return true;
    if (tooBigNumber()) {
      uni.showToast({ title: '数量只能填数字', icon: 'none' });
      return false;
    }
    saving.value = true;
    try {
      await saveStocktakeLines(stocktakeId.value, {
        portions: buildPortionPayload(batch),
        lines: buildLinePayload(batch),
      });
      const now = new Date();
      savedAt.value = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
      return true;
    } catch (err: any) {
      uni.showToast({
        title: err?.message || '没存上，稍后自动重试',
        icon: 'none',
      });
      return false;
    } finally {
      saving.value = false;
    }
  });
};

/** 输入停止 800ms 后自动保存（不是每次按键都发请求）。 */
const scheduleSave = () => {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    saveTimer = null;
    void saveNow();
  }, 800);
};

const flushSave = async (): Promise<boolean> => {
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
  if (!stocktakeId.value) return true;
  return saveNow();
};

const onPortionInput = (portion: InventoryStocktakePortion, event: any) => {
  const nextValue = String(event?.detail?.value ?? '');
  const prevValue = values.value[portion.id] ?? '';
  if (nextValue === prevValue) return;
  values.value = {
    ...values.value,
    [portion.id]: nextValue,
  };
  if (confirmedPortions.value.has(portion.id)) {
    const nextConfirmed = new Set(confirmedPortions.value);
    nextConfirmed.delete(portion.id);
    confirmedPortions.value = nextConfirmed;
  }
  saveQueue.markPortionDirty(portion.id, false);
  scheduleSave();
};

const onLineInput = (line: DraftLine, event: any) => {
  const nextValue = String(event?.detail?.value ?? '');
  const prevValue = lineValues.value[line.id] ?? '';
  if (nextValue === prevValue) return;
  lineValues.value = {
    ...lineValues.value,
    [line.id]: nextValue,
  };
  if (confirmedLines.value.has(line.id)) {
    const nextConfirmed = new Set(confirmedLines.value);
    nextConfirmed.delete(line.id);
    confirmedLines.value = nextConfirmed;
  }
  saveQueue.markLineDirty(line.id, false);
  scheduleSave();
};

const parseValidCount = (raw: string | undefined): number | null => {
  const text = (raw || '').trim();
  if (text === '') return null;
  const parsed = Number(text);
  if (!Number.isFinite(parsed) || parsed < 0) return Number.NaN;
  return parsed;
};

const confirmPortion = async (portion: InventoryStocktakePortion) => {
  const parsed = parseValidCount(values.value[portion.id]);
  if (parsed === null) {
    uni.showToast({ title: '请先填写数量', icon: 'none' });
    return;
  }
  if (Number.isNaN(parsed)) {
    uni.showToast({ title: '数量只能填非负数字', icon: 'none' });
    return;
  }
  if (confirmingIds.value.has(portion.id)) return;
  const nextBusy = new Set(confirmingIds.value);
  nextBusy.add(portion.id);
  confirmingIds.value = nextBusy;
  try {
    const confirmVersion = saveQueue.markPortionDirty(portion.id, true);
    const saved = await flushSave();
    if (
      !saved ||
      dirtyPortions.has(portion.id) ||
      saveQueue.getPortionVersion(portion.id) !== confirmVersion
    ) {
      saveQueue.cancelPortionConfirm(portion.id, confirmVersion);
      return;
    }
    const nextConfirmed = new Set(confirmedPortions.value);
    nextConfirmed.add(portion.id);
    confirmedPortions.value = nextConfirmed;
    if (typeof uni.vibrateShort === 'function') {
      uni.vibrateShort({ type: 'light', fail: () => {} });
    }
  } finally {
    const doneBusy = new Set(confirmingIds.value);
    doneBusy.delete(portion.id);
    confirmingIds.value = doneBusy;
  }
};

const confirmLine = async (line: DraftLine) => {
  const parsed = parseValidCount(lineValues.value[line.id]);
  if (parsed === null) {
    uni.showToast({ title: '请先填写数量', icon: 'none' });
    return;
  }
  if (Number.isNaN(parsed)) {
    uni.showToast({ title: '数量只能填非负数字', icon: 'none' });
    return;
  }
  if (confirmingIds.value.has(line.id)) return;
  const nextBusy = new Set(confirmingIds.value);
  nextBusy.add(line.id);
  confirmingIds.value = nextBusy;
  try {
    const confirmVersion = saveQueue.markLineDirty(line.id, true);
    const saved = await flushSave();
    if (
      !saved ||
      dirtyLines.has(line.id) ||
      saveQueue.getLineVersion(line.id) !== confirmVersion
    ) {
      saveQueue.cancelLineConfirm(line.id, confirmVersion);
      return;
    }
    const nextConfirmed = new Set(confirmedLines.value);
    nextConfirmed.add(line.id);
    confirmedLines.value = nextConfirmed;
    if (typeof uni.vibrateShort === 'function') {
      uni.vibrateShort({ type: 'light', fail: () => {} });
    }
  } finally {
    const doneBusy = new Set(confirmingIds.value);
    doneBusy.delete(line.id);
    confirmingIds.value = doneBusy;
  }
};

/** 新增一处存放点，位置可在该处标题栏按需设置。 */
const addPortion = async (
  line: DraftLine,
  portion?: InventoryStocktakePortion,
) => {
  await flushSave();
  try {
    const draft = await saveStocktakeLines(stocktakeId.value, {
      newPortions: [
        {
          lineId: line.id,
          procurementSkuId: portion?.procurementSkuId ?? null,
          locationLabel: null,
        },
      ],
    });
    hydrate(draft as any);
  } catch (err: any) {
    uni.showToast({ title: err?.message || '加不上，稍后再试', icon: 'none' });
  }
};

/** 删除多余存放处：未填数字直接删；已填数字先二次确认。 */
const removePortion = async (
  line: DraftLine,
  portion: InventoryStocktakePortion,
) => {
  if (!canRemovePortion(line, portion) || removingIds.value.has(portion.id)) {
    return;
  }
  const hasVal = hasPortionValue(portion);
  if (hasVal) {
    const confirmed = await new Promise<boolean>((resolve) => {
      uni.showModal({
        title: '删除这个存放处？',
        content: `这处已经录入了 ${values.value[portion.id]} ${line.stockUnitLabel}，删除后该数字会一并移除。确认删除吗？`,
        confirmText: '确认删除',
        success: (res) => resolve(Boolean(res.confirm)),
        fail: () => resolve(false),
      });
    });
    if (!confirmed) return;
  }

  const nextBusy = new Set(removingIds.value);
  nextBusy.add(portion.id);
  removingIds.value = nextBusy;
  try {
    saveQueue.forgetPortion(portion.id);
    await flushSave();
    const draft = await saveStocktakeLines(stocktakeId.value, {
      portions: [{ id: portion.id, remove: true }],
    });
    hydrate(draft as any);
    uni.showToast({
      title: hasVal ? '已删除该存放处' : '已删除空白存放处',
      icon: 'none',
    });
  } catch (err: any) {
    uni.showToast({
      title: err?.message || '删除失败，请重试',
      icon: 'none',
    });
  } finally {
    const doneBusy = new Set(removingIds.value);
    doneBusy.delete(portion.id);
    removingIds.value = doneBusy;
  }
};

/** 设置第 N 处的位置（可选，只影响显示与追溯，不影响合计）。 */
const setLocation = async (portion: InventoryStocktakePortion, index: number) => {
  const result = await new Promise<any>((resolve) => {
    uni.showModal({
      title: `第 ${index + 1} 处在哪里`,
      editable: true,
      placeholderText: '例如 冰柜2 / 第二批（可留空）',
      content: portion.locationLabel || '',
      confirmText: '保存',
      success: (res) => resolve(res),
      fail: () => resolve({}),
    });
  });
  if (!result?.confirm) return;

  const text = String(result.content || '').trim();
  await flushSave();
  try {
    const draft = await saveStocktakeLines(stocktakeId.value, {
      portions: [
        {
          id: portion.id,
          countedQuantityG:
            (values.value[portion.id] || '').trim() === ''
              ? null
              : Number(values.value[portion.id]),
          locationLabel: text || null,
        },
      ],
    });
    hydrate(draft as any);
  } catch (err: any) {
    uni.showToast({ title: err?.message || '没存上，稍后重试', icon: 'none' });
  }
};

const onToggleProcurement = async (line: DraftLine) => {
  if (!isAdmin || togglingIds.value.has(line.ingredientId)) return;
  const nextEnabled = !line.procurementEnabled;
  const nextSet = new Set(togglingIds.value);
  nextSet.add(line.ingredientId);
  togglingIds.value = nextSet;

  try {
    let result = await toggleIngredientProcurementEnabled(line.ingredientId, {
      enabled: nextEnabled,
    });

    if (!result.updated && result.requiresConfirmation) {
      const reasons: string[] = [];
      if ((result.affectedRecipeCount ?? 0) > 0) {
        const names = (result.affectedRecipeNames || []).join('、');
        const suffix = names ? `（如 ${names}）` : '';
        reasons.push(
          `关掉后有 ${result.affectedRecipeCount} 个食谱${suffix}在生产时将没有可采购的补剂`,
        );
      }
      if (result.hasStockBalance) {
        reasons.push('该原料当前还有库存余额，建议先盘一下（没有就填 0）再关闭');
      }
      const confirmed = await new Promise<boolean>((resolve) => {
        uni.showModal({
          title: '确认关闭「用于生产」？',
          content: `${reasons.join('；')}。仍要关闭吗？`,
          confirmText: '确认关闭',
          success: (res) => resolve(Boolean(res.confirm)),
          fail: () => resolve(false),
        });
      });
      if (!confirmed) return;

      result = await toggleIngredientProcurementEnabled(line.ingredientId, {
        enabled: nextEnabled,
        confirmForce: true,
      });
    }

    if (result.updated) {
      line.procurementEnabled = result.procurementEnabled;
      if (result.procurementEnabled) {
        if (line.ingredientType === 'SUPPLEMENT' && result.missingPurchaseSpec) {
          uni.showToast({
            title: '已开启用于生产，记得去后台补全采购规格',
            icon: 'none',
          });
        } else {
          uni.showToast({ title: '已开启用于生产', icon: 'none' });
        }
      } else if (
        line.ingredientType === 'SUPPLEMENT' &&
        line.supplementRetailEnabled
      ) {
        uni.showToast({
          title: '已关闭生产，商城在售不受影响',
          icon: 'none',
        });
      } else {
        uni.showToast({ title: '已关闭用于生产', icon: 'none' });
      }
    }
  } catch (err: any) {
    uni.showModal({
      title: '暂时无法切换',
      content: err?.message || '操作失败，请稍后再试',
      showCancel: false,
      confirmText: '知道了',
    });
  } finally {
    const updatedSet = new Set(togglingIds.value);
    updatedSet.delete(line.ingredientId);
    togglingIds.value = updatedSet;
  }
};

const onToggleInventoryTracked = async (line: DraftLine) => {
  if (!isAdmin || storageTogglingIds.value.has(line.ingredientId)) return;
  const nextTracked = !line.inventoryTracked;
  const nextSet = new Set(storageTogglingIds.value);
  nextSet.add(line.ingredientId);
  storageTogglingIds.value = nextSet;

  try {
    const result = await toggleIngredientInventoryTracked(line.ingredientId, {
      tracked: nextTracked,
    });
    if (result.updated) {
      line.inventoryTracked = result.inventoryTracked;
      if (!result.inventoryTracked) {
        line.currentStock = 0;
        // 清空该行本地未提交/已录入的实称数，与服务端保持一致
        const nextValues = { ...values.value };
        const nextConfirmedPortions = new Set(confirmedPortions.value);
        for (const portion of line.portions || []) {
          nextValues[portion.id] = '';
          nextConfirmedPortions.delete(portion.id);
          saveQueue.forgetPortion(portion.id);
        }
        values.value = nextValues;
        confirmedPortions.value = nextConfirmedPortions;

        const nextLineValues = { ...lineValues.value, [line.id]: '' };
        lineValues.value = nextLineValues;
        const nextConfirmedLines = new Set(confirmedLines.value);
        nextConfirmedLines.delete(line.id);
        confirmedLines.value = nextConfirmedLines;
        saveQueue.forgetLine(line.id);

        if (Math.abs(result.clearedStockG) > 0.0001) {
          uni.showToast({
            title: `已设为无需入库，已清零残留 ${fmt(result.clearedStockG)}${result.stockUnitLabel}`,
            icon: 'none',
          });
        } else {
          uni.showToast({
            title: '已设为无需入库',
            icon: 'none',
          });
        }
      } else {
        uni.showToast({ title: '已恢复为需入库', icon: 'none' });
      }
    }
  } catch (err: any) {
    uni.showModal({
      title: '暂时无法切换',
      content: err?.message || '操作失败，请稍后再试',
      showCancel: false,
      confirmText: '知道了',
    });
  } finally {
    const updatedSet = new Set(storageTogglingIds.value);
    updatedSet.delete(line.ingredientId);
    storageTogglingIds.value = updatedSet;
  }
};

const closeRetailFillSheet = () => {
  if (retailFillSheet.value.submitting) return;
  retailFillSheet.value.visible = false;
  retailFillSheet.value.line = null;
};

const onToggleRetail = async (line: DraftLine) => {
  if (
    !isAdmin ||
    line.ingredientType !== 'SUPPLEMENT' ||
    retailTogglingIds.value.has(line.ingredientId)
  ) {
    return;
  }
  const nextEnabled = !line.supplementRetailEnabled;
  const nextSet = new Set(retailTogglingIds.value);
  nextSet.add(line.ingredientId);
  retailTogglingIds.value = nextSet;

  try {
    let result = await toggleIngredientRetailEnabled(line.ingredientId, {
      enabled: nextEnabled,
    });

    if (!result.updated && result.requiresMissingFields && result.missingFields) {
      retailFillSheet.value = {
        visible: true,
        submitting: false,
        line,
        ingredientName: line.ingredientName,
        purchaseUnit: result.suggestions?.purchaseUnit || '瓶',
        missing: { ...result.missingFields },
        price: '',
        physicalForm: result.suggestions?.physicalForm || '',
        shelfLifeMonths: result.suggestions?.shelfLifeMonths
          ? String(result.suggestions.shelfLifeMonths)
          : '',
        suggestedShelfLifeMonths: result.suggestions?.shelfLifeMonths ?? null,
      };
      return;
    }

    if (!result.updated && result.requiresConfirmation) {
      const reasons: string[] = [];
      if (result.isLastRetailInGroup) {
        const groupLabel = result.equivalenceGroupName
          ? `「${result.equivalenceGroupName}」`
          : '同类替代组';
        reasons.push(
          `它是${groupLabel}里最后一款在售补剂，关掉后顾客将暂时买不到这类补剂`,
        );
      }
      if (result.hasStockBalance) {
        reasons.push('该补剂当前还有库存余额，建议先盘一下（没有就填 0）再下架');
      }
      const content =
        reasons.length > 0
          ? `${reasons.join('；')}。已下单的订单不受影响，仍要下架吗？`
          : `关闭后，顾客在商城和 DIY 补剂包里将不能选购「${line.ingredientName}」（已下单的订单不受影响）。确认下架吗？`;
      const confirmed = await new Promise<boolean>((resolve) => {
        uni.showModal({
          title: '确认关闭「商城在售」？',
          content,
          confirmText: '确认下架',
          success: (res) => resolve(Boolean(res.confirm)),
          fail: () => resolve(false),
        });
      });
      if (!confirmed) return;

      result = await toggleIngredientRetailEnabled(line.ingredientId, {
        enabled: false,
        confirmForce: true,
      });
    }

    if (result.updated) {
      line.supplementRetailEnabled = result.supplementRetailEnabled;
      line.retailReadyStatus = result.retailReadyStatus;
      if (result.supplementRetailEnabled) {
        uni.showToast({ title: '已开启商城在售', icon: 'none' });
      } else if (line.procurementEnabled) {
        uni.showToast({ title: '已下架，用于生产不受影响', icon: 'none' });
      } else {
        uni.showToast({ title: '已下架，该原料已归入「未启用」', icon: 'none' });
      }
    }
  } catch (err: any) {
    uni.showModal({
      title: '暂不支持商城在售',
      content: err?.message || '操作失败，请稍后再试',
      showCancel: false,
      confirmText: '知道了',
    });
  } finally {
    const updatedSet = new Set(retailTogglingIds.value);
    updatedSet.delete(line.ingredientId);
    retailTogglingIds.value = updatedSet;
  }
};

const submitRetailFillSheet = async () => {
  const sheet = retailFillSheet.value;
  if (!sheet.line || sheet.submitting) return;

  const payload: {
    enabled: true;
    pricePerPurchaseUnit?: number;
    physicalForm?: 'POWDER' | 'TABLET' | 'CAPSULE';
    shelfLifeMonths?: number;
  } = { enabled: true };

  if (sheet.missing.pricePerPurchaseUnit) {
    const price = Number((sheet.price || '').trim());
    if (!Number.isFinite(price) || price <= 0) {
      uni.showToast({ title: '请填写大于 0 的进货价', icon: 'none' });
      return;
    }
    payload.pricePerPurchaseUnit = price;
  }

  if (sheet.missing.physicalForm) {
    if (!sheet.physicalForm) {
      uni.showToast({ title: '请选择物理形态', icon: 'none' });
      return;
    }
    payload.physicalForm = sheet.physicalForm;
  }

  if (sheet.missing.shelfLifeMonths) {
    const months = Number((sheet.shelfLifeMonths || '').trim());
    if (!Number.isInteger(months) || months <= 0 || months > 120) {
      uni.showToast({ title: '请填写正确的保质期月数（1-120）', icon: 'none' });
      return;
    }
    payload.shelfLifeMonths = months;
  }

  sheet.submitting = true;
  try {
    const result = await toggleIngredientRetailEnabled(
      sheet.line.ingredientId,
      payload,
    );
    if (result.updated) {
      sheet.line.supplementRetailEnabled = true;
      sheet.line.retailReadyStatus = 'ON';
      sheet.visible = false;
      sheet.line = null;
      uni.showToast({ title: '资料已补齐，已开启商城在售', icon: 'none' });
      return;
    }
    if (result.blockingMessages?.length) {
      uni.showModal({
        title: '还差一点资料',
        content: result.blockingMessages.join('；'),
        showCancel: false,
        confirmText: '知道了',
      });
    }
  } catch (err: any) {
    uni.showModal({
      title: '暂无法上架',
      content: err?.message || '保存失败，请稍后重试',
      showCancel: false,
      confirmText: '知道了',
    });
  } finally {
    sheet.submitting = false;
  }
};

const base64ToPreviewSrc = (base64: string, tag: string): string => {
  try {
    const fs = uni.getFileSystemManager();
    const filePath = `${wx.env.USER_DATA_PATH}/stocktake_preview_${tag}_${Date.now()}.png`;
    fs.writeFileSync(filePath, uni.base64ToArrayBuffer(base64), 'binary');
    return filePath;
  } catch {
    return `data:image/png;base64,${base64}`;
  }
};

const syncPrinterStatus = () => {
  const connected = jcPrinter.isConnectedPrinter();
  isPrinterConnected.value = connected;
  if (connected) {
    printerName.value = jcPrinter.getConnName() || printerName.value || '';
  } else {
    printerName.value = '';
  }
};

const ensureDisconnectWatch = () => {
  if (!stopDisconnectWatch) {
    stopDisconnectWatch = jcPrinter.onDisconnect(() => {
      isPrinterConnected.value = false;
      printerName.value = '';
    });
  }
};

const tryAutoConnectPrinter = async () => {
  ensureDisconnectWatch();
  isAutoConnecting.value = true;
  try {
    storePrintersConfig.value = await fetchStoreLabelPrinters({ force: true });
    if (jcPrinter.isConnectedPrinter()) {
      syncPrinterStatus();
      return;
    }
    const ok = await jcPrinter.autoConnect();
    isPrinterConnected.value = ok;
    printerName.value = ok ? jcPrinter.getConnName() || '' : '';
  } catch {
    isPrinterConnected.value = false;
    printerName.value = '';
  } finally {
    isAutoConnecting.value = false;
  }
};

const reconnectBoundPrinter = async () => {
  ensureDisconnectWatch();
  if (!boundPrinter.value) {
    await handleConnectPrinter();
    return;
  }
  const ok = await jcPrinter.connect(boundPrinter.value.bluetoothName);
  isPrinterConnected.value = ok;
  if (ok) {
    printerName.value = jcPrinter.getConnName() || boundPrinter.value.bluetoothName;
  } else {
    printerName.value = '';
    uni.showModal({
      title: '未连上打印机',
      content: buildSlotConnectGuideText(PRINTER_SLOT, storePrintersConfig.value),
      showCancel: false,
      confirmText: '知道了',
    });
  }
};

const refreshLabelPreview = async (): Promise<boolean> => {
  const sheet = labelPrintSheet.value;
  if (!sheet.ingredientId) return false;
  const seq = ++labelFetchSeq;
  const requestedExpiry =
    sheet.ingredientType === 'SUPPLEMENT' ? sheet.expiryDate.trim() : '';

  sheet.loading = true;
  sheet.error = '';
  try {
    const res = await getIngredientLabelImage(
      sheet.ingredientId,
      requestedExpiry || undefined,
    );
    if (seq !== labelFetchSeq) return false;
    sheet.imageBase64 = res.imageBase64;
    sheet.loadedExpiryDate = requestedExpiry;
    sheet.previewSrc = base64ToPreviewSrc(res.imageBase64, sheet.ingredientId);
    return true;
  } catch (err: any) {
    if (seq !== labelFetchSeq) return false;
    sheet.imageBase64 = '';
    sheet.previewSrc = '';
    sheet.error = describeLabelLoadError(err);
    return false;
  } finally {
    if (seq === labelFetchSeq) {
      sheet.loading = false;
    }
  }
};

const openLabelPrintSheet = (line: DraftLine) => {
  if (!canPrintLabel(line)) return;
  const type = line.ingredientType === 'FOOD' ? 'FOOD' : 'SUPPLEMENT';
  showPrinterList.value = false;
  labelPrintSheet.value = {
    visible: true,
    loading: true,
    printing: false,
    error: '',
    ingredientId: line.ingredientId,
    ingredientName: line.ingredientName,
    ingredientType: type,
    expiryDate: '',
    loadedExpiryDate: '',
    copies: 1,
    imageBase64: '',
    previewSrc: '',
  };
  void tryAutoConnectPrinter();
  void refreshLabelPreview();
};

const closeLabelPrintSheet = () => {
  if (labelPrintSheet.value.printing) return;
  if (labelPreviewTimer) {
    clearTimeout(labelPreviewTimer);
    labelPreviewTimer = null;
  }
  showPrinterList.value = false;
  labelPrintSheet.value.visible = false;
  // 关闭标签打印弹窗即自动释放蓝牙，让分装区同事随时可用小标签机
  jcPrinter.disconnect();
  isPrinterConnected.value = false;
  printerName.value = '';
};

const onLabelExpiryInput = () => {
  if (labelPreviewTimer) clearTimeout(labelPreviewTimer);
  labelPreviewTimer = setTimeout(() => {
    labelPreviewTimer = null;
    if (labelPrintSheet.value.visible) {
      void refreshLabelPreview();
    }
  }, 450);
};

const changeLabelCopies = (delta: number) => {
  const next = labelPrintSheet.value.copies + delta;
  if (next < 1 || next > 10) return;
  labelPrintSheet.value.copies = next;
};

const confirmCrossSlotRebind = (
  printer: ScannedPrinterDisplayItem,
): Promise<boolean> => {
  return new Promise((resolve) => {
    uni.showModal({
      title: '确认改绑打印机？',
      content: buildCrossSlotRebindWarning(printer, PRINTER_SLOT),
      confirmText: '确认改绑',
      cancelText: '取消',
      success: (res) => resolve(Boolean(res.confirm)),
      fail: () => resolve(false),
    });
  });
};

const selectPrinter = async (printer: ScannedPrinterDisplayItem) => {
  const name = printer?.name;
  if (!name) return;
  showPrinterList.value = false;
  ensureDisconnectWatch();
  if (printer.isOtherSlot) {
    const confirmed = await confirmCrossSlotRebind(printer);
    if (!confirmed) return;
  }
  const prevBluetoothName = boundPrinter.value?.bluetoothName || '';
  const ok = await jcPrinter.connect(name);
  isPrinterConnected.value = ok;
  if (ok) {
    printerName.value = jcPrinter.getConnName() || name;
    const isNewBinding = !isSameBluetoothName(prevBluetoothName, name);
    try {
      storePrintersConfig.value = await saveStoreLabelPrinterSlot(PRINTER_SLOT, {
        bluetoothName: name,
        deviceId: printer.deviceId || null,
      });
      if (isNewBinding && !printer.hasCustomAlias) {
        openRenameModal();
      } else if (isNewBinding) {
        uni.showToast({
          title: `已绑定「${boundPrinter.value?.alias || printer.displayName}」`,
          icon: 'success',
        });
      }
    } catch {
      uni.showToast({ title: '已连接，但同步全店配置失败', icon: 'none' });
    }
  } else {
    printerName.value = '';
    uni.showToast({ title: '连接失败，请确认标签机已开机', icon: 'none' });
  }
};

const openRenameModal = () => {
  renameTargetBluetoothName.value =
    boundPrinter.value?.bluetoothName || printerName.value || '';
  renameDraft.value =
    boundPrinter.value?.alias || LABEL_PRINTER_SLOT_META[PRINTER_SLOT].defaultAlias;
  showRenameModal.value = true;
};

const openRenameForPrinter = (printer: ScannedPrinterDisplayItem) => {
  renameTargetBluetoothName.value = printer.name;
  renameDraft.value = printer.hasCustomAlias ? printer.displayName : '';
  showRenameModal.value = true;
};

const closeRenameModal = () => {
  if (savingAlias.value) return;
  showRenameModal.value = false;
  renameTargetBluetoothName.value = '';
};

const savePrinterAlias = async () => {
  const nextAlias = renameDraft.value.trim();
  if (!nextAlias) {
    uni.showToast({ title: '请输入打印机名称', icon: 'none' });
    return;
  }
  const targetBluetoothName =
    renameTargetBluetoothName.value || boundPrinter.value?.bluetoothName || '';
  savingAlias.value = true;
  try {
    storePrintersConfig.value = targetBluetoothName
      ? await saveStoreLabelPrinterAlias(targetBluetoothName, nextAlias)
      : await saveStoreLabelPrinterSlot(PRINTER_SLOT, {
          alias: nextAlias,
        });
    if (availablePrinters.value.length > 0) {
      availablePrinters.value = decorateScannedPrinters(
        availablePrinters.value.map((item) => item.raw),
        PRINTER_SLOT,
        storePrintersConfig.value,
      );
    }
    showRenameModal.value = false;
    renameTargetBluetoothName.value = '';
    uni.showToast({ title: '已命名并全店同步', icon: 'success' });
  } catch (err: any) {
    uni.showToast({ title: err?.message || '保存名称失败', icon: 'none' });
  } finally {
    savingAlias.value = false;
  }
};

const handleUnbindPrinter = () => {
  if (!boundPrinter.value || savingAlias.value) return;
  uni.showModal({
    title: '解除绑定？',
    content: `确定解除「${boundPrinter.value.alias}」与 40×60mm 小标签（补剂/盘点）的绑定吗？解除后全店手机将不再自动连接它。`,
    confirmText: '解除绑定',
    cancelText: '取消',
    success: async (res) => {
      if (!res.confirm) return;
      savingAlias.value = true;
      try {
        storePrintersConfig.value = await clearStoreLabelPrinterSlot(PRINTER_SLOT);
        jcPrinter.disconnect();
        isPrinterConnected.value = false;
        printerName.value = '';
        showRenameModal.value = false;
        uni.showToast({ title: '已解除绑定', icon: 'success' });
      } catch (err: any) {
        uni.showToast({ title: err?.message || '解除失败', icon: 'none' });
      } finally {
        savingAlias.value = false;
      }
    },
  });
};

const handleConnectPrinter = async () => {
  try {
    storePrintersConfig.value = await fetchStoreLabelPrinters({ force: true });
    const printers = await jcPrinter.scanPrinter();
    if (!printers || printers.length === 0) {
      uni.showModal({
        title: '没搜到标签机',
        content: '请确认手机蓝牙已开启、精臣标签机已开机且在 2 米以内，再试一次。',
        showCancel: false,
        confirmText: '知道了',
      });
      return;
    }
    const decorated = decorateScannedPrinters(
      printers,
      PRINTER_SLOT,
      storePrintersConfig.value,
    );
    availablePrinters.value = decorated;
    if (decorated.length === 1 && !decorated[0].isOtherSlot) {
      await selectPrinter(decorated[0]);
      return;
    }
    showPrinterList.value = true;
  } catch (err: any) {
    uni.showModal({
      title: '搜索失败',
      content: err?.message || '请检查蓝牙权限后重试',
      showCancel: false,
      confirmText: '知道了',
    });
  }
};

const handlePrintIngredientLabel = async () => {
  const sheet = labelPrintSheet.value;
  if (sheet.printing) return;

  if (!jcPrinter.isConnectedPrinter()) {
    await tryAutoConnectPrinter();
    if (!jcPrinter.isConnectedPrinter()) {
      uni.showModal({
        title: '打印机未连接',
        content: buildSlotConnectGuideText(PRINTER_SLOT, storePrintersConfig.value),
        showCancel: false,
        confirmText: '知道了',
      });
      return;
    }
  }

  const desiredExpiry =
    sheet.ingredientType === 'SUPPLEMENT' ? sheet.expiryDate.trim() : '';
  if (!sheet.imageBase64 || sheet.loadedExpiryDate !== desiredExpiry) {
    const ok = await refreshLabelPreview();
    if (!ok || !sheet.imageBase64) return;
  }

  sheet.printing = true;
  uni.showLoading({ title: `正在打印 ${sheet.copies} 张…`, mask: true });
  const startedAt = Date.now();
  try {
    await jcPrinter.printLabelFromImage(
      sheet.imageBase64,
      sheet.copies,
      LABEL_CANVAS_ID,
      componentProxy.value,
    );
    const kind = classifyLabelPrintError(null, Date.now() - startedAt);
    uni.hideLoading();
    if (kind === 'timeout') {
      const failure = describeLabelPrintFailure('timeout', 0, sheet.copies);
      uni.showModal({
        title: failure.title,
        content: failure.hint,
        showCancel: false,
        confirmText: '知道了',
      });
      return;
    }
    uni.showToast({ title: `已打印 ${sheet.copies} 张标签`, icon: 'success' });
  } catch (err: any) {
    uni.hideLoading();
    const kind = classifyLabelPrintError(err, Date.now() - startedAt);
    const failure = describeLabelPrintFailure(kind, 0, sheet.copies, err?.message);
    uni.showModal({
      title: failure.title,
      content: failure.hint,
      showCancel: false,
      confirmText: '知道了',
    });
  } finally {
    sheet.printing = false;
  }
};

const onNext = async () => {
  if (saving.value) return;
  const filledLinesCount = countableLines.value.filter((line) =>
    hasLineValue(line),
  ).length;
  if (filledLinesCount === 0) {
    uni.showToast({ title: '先填至少一项实称', icon: 'none' });
    return;
  }
  const pendingCount = pendingLinesCount.value;
  if (pendingCount > 0) {
    const confirmedPending = await new Promise<boolean>((resolve) => {
      uni.showModal({
        title: '还有待确认项',
        content: `有 ${pendingCount} 项已填数量但未点「确认」，继续将会一并保存并进入核对。继续吗？`,
        confirmText: '保存继续',
        success: (res) => resolve(Boolean(res.confirm)),
        fail: () => resolve(false),
      });
    });
    if (!confirmedPending) return;
  }
  const skippedActive = activeLinesCount.value - activeCountedLines.value;
  const totalSkipped = countableLines.value.length - filledLinesCount;
  if (skippedActive > 0 && pendingCount === 0 && !isOpening.value) {
    const confirmed = await new Promise<boolean>((resolve) => {
      uni.showModal({
        title: '还有未盘项',
        content: `还有 ${skippedActive} 项在用原料没盘，这些不会调整库存。继续吗？`,
        confirmText: '继续',
        success: (res) => resolve(Boolean(res.confirm)),
        fail: () => resolve(false),
      });
    });
    if (!confirmed) return;
  }

  const saved = await flushSave();
  if (!saved) {
    uni.showToast({ title: '没保存上，检查网络后重试', icon: 'none' });
    return;
  }
  try {
    await previewStocktake(stocktakeId.value, totalSkipped > 0);
    uni.redirectTo({
      url: `/pages/staff-inventory/stocktake-result?id=${stocktakeId.value}&mode=preview`,
    });
  } catch (err: any) {
    uni.showToast({ title: err?.message || '预览失败', icon: 'none' });
  }
};

const restart = async () => {
  loading.value = true;
  try {
    if (stocktakeId.value) await cancelStocktake(stocktakeId.value);
  } catch {
    // 草稿可能已不存在；继续开新单
  }
  await bootstrap();
};

const onCancel = async () => {
  if (!stocktakeId.value) {
    uni.navigateBack();
    return;
  }
  const confirmed = await new Promise<boolean>((resolve) => {
    uni.showModal({
      title: '取消盘点',
      content: '已填的数字会丢失，库存流水不会有变化。确定取消吗？',
      success: (res) => resolve(Boolean(res.confirm)),
      fail: () => resolve(false),
    });
  });
  if (!confirmed) return;
  try {
    await cancelStocktake(stocktakeId.value);
    uni.navigateBack();
  } catch (err: any) {
    uni.showToast({ title: err?.message || '取消失败，请重试', icon: 'none' });
  }
};
</script>

<style scoped>
.page {
  height: 100vh;
  display: flex;
  flex-direction: column;
  background: #fbfcf7;
}
.state {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 16rpx;
  padding: 48rpx;
  color: #4b5b51;
  font-size: 26rpx;
}
.state .btn { flex: none; width: 360rpx; }
.state.soft { padding: 40rpx; color: #7a8a80; }
.state-title { font-size: 32rpx; font-weight: 600; color: #1e3a2f; }
.state-hint { text-align: center; line-height: 1.6; }

.top {
  padding: 20rpx 28rpx 14rpx;
  background: #fff;
  border-bottom: 1rpx solid #e8ede7;
}
.top-line { display: flex; align-items: center; justify-content: space-between; }
.progress-group { display: flex; align-items: baseline; gap: 12rpx; }
.progress-text { font-size: 30rpx; font-weight: 600; color: #1e3a2f; }
.progress-sub { font-size: 24rpx; color: #7a8a80; }
.cancel { font-size: 24rpx; color: #8a5a44; padding: 6rpx 0 6rpx 16rpx; }
.bar { margin-top: 12rpx; height: 10rpx; border-radius: 999rpx; background: #eef2ec; overflow: hidden; }
.bar-fill { height: 100%; background: #1e3a2f; transition: width 0.2s ease; }

.type-tabs {
  display: flex;
  background: #fff;
  border-bottom: 1rpx solid #e8ede7;
  padding: 0 12rpx;
}
.type-tab {
  position: relative;
  flex: 1;
  height: 70rpx;
  display: flex;
  align-items: center;
  justify-content: center;
}
.type-tab-text {
  font-size: 28rpx;
  color: #6b7a70;
  font-weight: 500;
}
.type-tab.active .type-tab-text {
  color: #1e3a2f;
  font-weight: 600;
}
.type-tab-bar {
  position: absolute;
  bottom: 0;
  width: 48rpx;
  height: 6rpx;
  border-radius: 999rpx;
  background: #1e3a2f;
}

.toolbar {
  padding: 14rpx 24rpx 10rpx;
  background: #fbfcf7;
}
.search-box {
  position: relative;
  display: flex;
  align-items: center;
}
.search-input {
  flex: 1;
  height: 64rpx;
  padding: 0 64rpx 0 24rpx;
  border-radius: 999rpx;
  background: #fff;
  border: 1rpx solid #e4ebe2;
  font-size: 26rpx;
  color: #1e3a2f;
}
.search-clear {
  position: absolute;
  right: 16rpx;
  width: 44rpx;
  height: 44rpx;
  line-height: 44rpx;
  text-align: center;
  border-radius: 999rpx;
  background: #eef2ec;
  color: #6b7a70;
  font-size: 28rpx;
}
.filter-panel {
  margin-top: 12rpx;
  display: flex;
  flex-direction: column;
  gap: 10rpx;
}
.filter-row {
  display: flex;
  align-items: center;
  gap: 12rpx;
}
.filter-label {
  width: 52rpx;
  flex-shrink: 0;
  font-size: 22rpx;
  color: #7a8a80;
  font-weight: 500;
}
.seg-control {
  display: inline-flex;
  align-items: center;
  padding: 4rpx;
  border-radius: 16rpx;
  background: #edf2ec;
  gap: 4rpx;
  flex-shrink: 0;
}
.seg-control.disabled {
  opacity: 0.45;
}
.seg-item {
  height: 44rpx;
  line-height: 44rpx;
  padding: 0 22rpx;
  border-radius: 12rpx;
  font-size: 24rpx;
  color: #55665c;
  font-weight: 500;
}
.seg-item.active {
  background: #fff;
  color: #1e3a2f;
  font-weight: 600;
  box-shadow: 0 2rpx 6rpx rgba(30, 58, 47, 0.08);
}
.filter-count {
  margin-left: auto;
  font-size: 22rpx;
  color: #7a8a80;
  flex-shrink: 0;
}
.scope-scroll {
  flex: 1;
  min-width: 0;
  white-space: nowrap;
}
.scope-group {
  display: inline-flex;
  align-items: center;
  gap: 10rpx;
}
.scope-pill {
  height: 48rpx;
  line-height: 48rpx;
  padding: 0 20rpx;
  border-radius: 999rpx;
  background: #fff;
  border: 1rpx solid #dde5da;
  color: #55665c;
  font-size: 24rpx;
  flex-shrink: 0;
  box-sizing: border-box;
}
.scope-pill.active {
  background: #e4f0e8;
  border-color: #8cb59c;
  color: #1e3a2f;
  font-weight: 600;
}
.scope-pill.warm.active {
  background: #f5ebe0;
  border-color: #d6b696;
  color: #8a5a44;
}

.list {
  flex: 1;
  height: 0;
  padding: 8rpx 24rpx 16rpx;
  box-sizing: border-box;
}
.row {
  margin-bottom: 18rpx;
  border-radius: 24rpx;
  background: #fff;
  border: 1rpx solid #e4ebe2;
  border-left: 8rpx solid #cbd7cf;
  overflow: hidden;
  box-shadow: 0 2rpx 8rpx rgba(30, 58, 47, 0.04);
}
.row.done {
  border-color: #a6c9b4;
  border-left: 8rpx solid #1e3a2f;
  background: #f2f8f3;
}
.row.pending {
  border-color: #e6c67e;
  border-left: 8rpx solid #d4922a;
  background: #fffcf3;
}

/* 第一层：认货区 */
.card-head {
  padding: 20rpx 24rpx 14rpx;
}
.row-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12rpx;
}
.name {
  font-size: 32rpx;
  color: #1e3a2f;
  font-weight: 600;
  line-height: 1.35;
}
.head-right {
  display: flex;
  align-items: center;
  gap: 10rpx;
  flex-shrink: 0;
}
.line-total {
  font-size: 24rpx;
  color: #4b5b51;
  font-weight: 500;
}
.state-badge {
  padding: 4rpx 12rpx;
  border-radius: 10rpx;
  font-size: 24rpx;
  font-weight: 500;
  flex-shrink: 0;
}
.state-badge.done {
  background: #d6eadb;
  color: #1e3a2f;
}
.state-badge.pending {
  background: #fdebc6;
  color: #8a5600;
}
.state-badge.todo {
  background: #eef2ec;
  color: #4b5b51;
}
.stock-meta-row {
  display: inline-flex;
  align-items: baseline;
  gap: 10rpx;
  margin-top: 8rpx;
  padding: 4rpx 14rpx;
  border-radius: 10rpx;
  background: #f2f6f2;
}
.stock-meta-label {
  font-size: 22rpx;
  color: #5b6d62;
}
.stock-meta-value {
  font-size: 24rpx;
  font-weight: 600;
  color: #1e3a2f;
}
.stock-meta-value.zero {
  color: #7a8a80;
  font-weight: 500;
}
.stock-meta-value.negative {
  color: #b2433a;
}
.state-badge.no-storage {
  background: #f5eee6;
  color: #8a5a44;
}
.row.untracked {
  background: #fafaf7;
  border-color: #e8e6de;
}
.no-storage-tag {
  padding: 4rpx 14rpx;
  border-radius: 999rpx;
  font-size: 24rpx;
  background: #f5eee6;
  color: #8a5a44;
  border: 1rpx solid #e7d5c3;
}
.no-storage-body {
  padding: 14rpx 18rpx;
  border-radius: 16rpx;
  background: #f5f4ef;
}
.no-storage-hint {
  font-size: 24rpx;
  color: #726c62;
  line-height: 1.5;
}
.spec-line {
  margin-top: 8rpx;
  font-size: 24rpx;
  line-height: 1.5;
  color: #4b5b51;
  word-break: break-word;
}
.spec-brand {
  color: #1e3a2f;
  font-weight: 600;
}
.spec-text {
  color: #4b5b51;
}
.staff-tags {
  display: flex;
  align-items: center;
  gap: 10rpx;
  flex-wrap: wrap;
  margin-top: 10rpx;
}
.staff-tag {
  padding: 4rpx 14rpx;
  border-radius: 999rpx;
  font-size: 24rpx;
  background: #f2f4f0;
  color: #4b5b51;
}
.staff-tag.on {
  background: #e8f2ec;
  color: #1e3a2f;
}
.retail-tag {
  padding: 4rpx 14rpx;
  border-radius: 999rpx;
  font-size: 24rpx;
  background: #fff4df;
  color: #8a5210;
  border: 1rpx solid #f0d7a8;
  flex-shrink: 0;
}

/* 第二层：录入区 */
.card-body {
  padding: 0 24rpx 18rpx;
}
.portion-block {
  padding: 4rpx 0;
}
.portion-block.multi {
  padding: 14rpx 16rpx;
  margin-bottom: 12rpx;
  border-radius: 18rpx;
  background: rgba(246, 249, 245, 0.9);
  border: 1rpx solid #e6ede5;
}
.portion-meta {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12rpx;
  margin-bottom: 12rpx;
  font-size: 24rpx;
}
.portion-meta-left {
  display: flex;
  align-items: center;
  gap: 10rpx;
  min-width: 0;
  flex: 1;
}
.loc-no {
  padding: 2rpx 10rpx;
  border-radius: 8rpx;
  background: #e7eee8;
  color: #4a5d51;
  font-weight: 500;
  flex-shrink: 0;
}
.loc-text {
  color: #1e3a2f;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.loc-text.empty {
  color: #7a8a80;
}
.portion-meta-actions {
  display: flex;
  align-items: center;
  gap: 12rpx;
  flex-shrink: 0;
}
.portion-action-add {
  padding: 4rpx 12rpx;
  border-radius: 10rpx;
  background: #e8f2ec;
  color: #1e3a2f;
  font-size: 24rpx;
}
.portion-delete {
  padding: 4rpx 14rpx;
  border-radius: 10rpx;
  background: #f4f5f3;
  color: #8a5a44;
  font-size: 24rpx;
}
.portion-delete.empty {
  background: #fbeceb;
  color: #b2433a;
}
.portion-delete.busy {
  opacity: 0.5;
}
.portion-sku-line {
  margin-bottom: 10rpx;
  font-size: 24rpx;
  line-height: 1.45;
  color: #4b5b51;
  word-break: break-word;
}
.portion-input-row {
  display: flex;
  align-items: center;
  gap: 14rpx;
}
.input {
  flex: 1;
  min-width: 0;
  height: 80rpx;
  padding: 0 20rpx;
  border-radius: 16rpx;
  background: #f6f8f4;
  border: 2rpx solid #d7e1d5;
  font-size: 34rpx;
  font-weight: 600;
  color: #1e3a2f;
  text-align: right;
  box-sizing: border-box;
}
.input.pending {
  background: #fff;
  border-color: #d4922a;
}
.input.confirmed {
  background: #fff;
  border-color: #88b49a;
  color: #1e3a2f;
}
.unit-inline {
  flex: 0 0 auto;
  min-width: 36rpx;
  font-size: 26rpx;
  font-weight: 500;
  color: #4b5b51;
}
.confirm-btn {
  flex: 0 0 auto;
  height: 80rpx;
  line-height: 80rpx;
  margin: 0;
  padding: 0 30rpx;
  border-radius: 16rpx;
  background: #1e3a2f;
  color: #fbfcf7;
  font-size: 26rpx;
  font-weight: 600;
}
.confirm-btn::after,
.confirmed-btn::after {
  border: none;
}
.confirm-btn[disabled],
.confirmed-btn[disabled] {
  opacity: 0.65;
}
.confirmed-btn {
  flex: 0 0 auto;
  height: 80rpx;
  line-height: 76rpx;
  margin: 0;
  padding: 0 22rpx;
  border-radius: 16rpx;
  background: #e2f0e6;
  color: #1e3a2f;
  border: 2rpx solid #9ec2ad;
  font-size: 26rpx;
  font-weight: 500;
  box-sizing: border-box;
}
.confirm-placeholder {
  flex: 0 0 auto;
  height: 80rpx;
  line-height: 80rpx;
  padding: 0 20rpx;
  border-radius: 16rpx;
  background: #f1f4ee;
  color: #56665c;
  font-size: 24rpx;
}
.portion-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16rpx;
  margin-top: 12rpx;
}
.portion-footer-right {
  display: flex;
  align-items: center;
  gap: 14rpx;
  flex-shrink: 0;
}
.add-location-btn {
  padding: 8rpx 16rpx 4rpx 0;
  font-size: 24rpx;
  font-weight: 500;
  color: #2d5a47;
}
.portion-count-hint {
  font-size: 24rpx;
  color: #56665c;
}
.print-label-btn {
  padding: 8rpx 20rpx;
  border-radius: 14rpx;
  background: #1e3a2f;
}
.print-label-btn-text {
  font-size: 24rpx;
  font-weight: 600;
  color: #fbfcf7;
}

/* 第三层：管理员底部开关条 */
.card-admin-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16rpx;
  padding: 14rpx 24rpx;
  background: rgba(244, 247, 242, 0.78);
  border-top: 1rpx dashed #dde5da;
}
.admin-toggle {
  display: flex;
  align-items: center;
  gap: 12rpx;
  padding: 4rpx 0;
}
.admin-toggle.busy {
  opacity: 0.55;
}
.admin-toggle-text {
  font-size: 24rpx;
  font-weight: 500;
  color: #6c7c71;
}
.admin-toggle.on .admin-toggle-text {
  color: #1e3a2f;
}
.admin-toggle.retail-on .admin-toggle-text {
  color: #995c14;
}
.admin-toggle.no-storage .admin-toggle-text {
  color: #8a5a44;
}
.switch-track {
  width: 68rpx;
  height: 38rpx;
  border-radius: 999rpx;
  background: #ccd5ce;
  padding: 4rpx;
  box-sizing: border-box;
  display: flex;
  align-items: center;
  justify-content: flex-start;
}
.admin-toggle.on .switch-track {
  background: #1e3a2f;
  justify-content: flex-end;
}
.admin-toggle.retail-on .switch-track {
  background: #c57b24;
  justify-content: flex-end;
}
.admin-toggle.unsupported .switch-track {
  opacity: 0.45;
}
.switch-thumb {
  width: 30rpx;
  height: 30rpx;
  border-radius: 999rpx;
  background: #fff;
}
.non-retail-hint {
  font-size: 24rpx;
  color: #6b7a70;
}

.autosave { text-align: center; font-size: 24rpx; color: #7a8a80; padding: 6rpx 0; }
.autosave-pending { color: #8a5600; font-weight: 500; }
.bottom {
  display: flex;
  gap: 16rpx;
  padding: 10rpx 24rpx calc(16rpx + env(safe-area-inset-bottom));
  background: #fff;
  border-top: 1rpx solid #e8ede7;
}
.btn {
  flex: 1;
  height: 84rpx;
  line-height: 84rpx;
  border-radius: 999rpx;
  font-size: 28rpx;
}
.btn.ghost { background: #f1f4ee; color: #1e3a2f; }
.btn.primary { background: #1e3a2f; color: #fbfcf7; }

/* 补齐上架资料底部抽屉 */
.sheet-mask {
  position: fixed;
  inset: 0;
  background: rgba(15, 29, 23, 0.52);
  display: flex;
  flex-direction: column;
  justify-content: flex-end;
  z-index: 999;
}
.sheet-card {
  background: #fff;
  border-radius: 32rpx 32rpx 0 0;
  padding: 32rpx 32rpx calc(32rpx + env(safe-area-inset-bottom));
  max-height: 82vh;
  overflow-y: auto;
}
.sheet-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16rpx;
  margin-bottom: 24rpx;
}
.sheet-title-group {
  display: flex;
  flex-direction: column;
  gap: 6rpx;
}
.sheet-title {
  font-size: 32rpx;
  font-weight: 600;
  color: #1e3a2f;
}
.sheet-subtitle {
  font-size: 24rpx;
  color: #6c7c71;
}
.sheet-close {
  font-size: 44rpx;
  line-height: 1;
  color: #8a9a90;
  padding: 0 8rpx;
}
.sheet-fields {
  display: flex;
  flex-direction: column;
  gap: 24rpx;
}
.sheet-field {
  display: flex;
  flex-direction: column;
  gap: 10rpx;
}
.sheet-label {
  font-size: 26rpx;
  font-weight: 500;
  color: #1e3a2f;
}
.sheet-req {
  color: #c94a3f;
  margin-left: 4rpx;
}
.sheet-tip {
  font-size: 24rpx;
  font-weight: 400;
  color: #6b7a70;
}
.sheet-input {
  height: 80rpx;
  padding: 0 24rpx;
  border-radius: 18rpx;
  background: #f6f8f4;
  border: 2rpx solid #d7e1d5;
  font-size: 28rpx;
  color: #1e3a2f;
  box-sizing: border-box;
}
.form-picker {
  display: flex;
  gap: 16rpx;
}
.form-pill {
  flex: 1;
  height: 76rpx;
  line-height: 76rpx;
  text-align: center;
  border-radius: 18rpx;
  background: #f4f7f2;
  border: 2rpx solid #dde5da;
  color: #4b5b51;
  font-size: 26rpx;
  font-weight: 500;
  box-sizing: border-box;
}
.form-pill.active {
  background: #1e3a2f;
  border-color: #1e3a2f;
  color: #fbfcf7;
}
.sheet-note {
  padding: 18rpx 20rpx;
  border-radius: 16rpx;
  background: #f7f9f5;
  font-size: 24rpx;
  color: #5e6e64;
  line-height: 1.5;
}
.sheet-actions {
  display: flex;
  gap: 20rpx;
  margin-top: 32rpx;
}
.sheet-btn {
  height: 84rpx;
  line-height: 84rpx;
  border-radius: 999rpx;
  font-size: 28rpx;
  margin: 0;
}
.sheet-btn::after {
  border: none;
}
.sheet-btn.ghost {
  flex: 1;
  background: #eff3ed;
  color: #4b5b51;
}
.sheet-btn.primary {
  flex: 1.6;
  background: #1e3a2f;
  color: #fbfcf7;
  font-weight: 600;
}

/* 原料标签打印弹窗样式 */
.printer-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16rpx;
  padding: 16rpx 20rpx;
  border-radius: 18rpx;
  background: #f6f8f4;
  border: 1rpx solid #dde5da;
  margin-bottom: 20rpx;
}
.printer-bar-info {
  display: flex;
  flex-direction: column;
  gap: 6rpx;
  min-width: 0;
  flex: 1;
}
.printer-bar-top {
  display: flex;
  align-items: center;
  gap: 10rpx;
  min-width: 0;
}
.printer-dot {
  width: 14rpx;
  height: 14rpx;
  border-radius: 50%;
  background: #c7c3b2;
  flex-shrink: 0;
}
.printer-dot.connected {
  background: #2f7d4d;
}
.printer-dot.connecting {
  background: #c68d2e;
}
.printer-bar-name {
  font-size: 25rpx;
  font-weight: 600;
  color: #8a5a44;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.printer-bar-name.connected {
  color: #1e3a2f;
}
.printer-bar-sub {
  font-size: 21rpx;
  color: #6b776e;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.printer-bar-actions {
  display: flex;
  align-items: center;
  gap: 8rpx;
  flex-shrink: 0;
}
.printer-mini-btn {
  flex: 0 0 auto;
  height: 56rpx;
  line-height: 56rpx;
  margin: 0;
  padding: 0 18rpx;
  border-radius: 999rpx;
  background: #e8f2ec;
  color: #1e3a2f;
  font-size: 22rpx;
  font-weight: 500;
}
.printer-mini-btn::after {
  border: none;
}
.printer-connect-btn {
  flex: 0 0 auto;
  height: 56rpx;
  line-height: 56rpx;
  margin: 0;
  padding: 0 22rpx;
  border-radius: 999rpx;
  background: #1e3a2f;
  color: #fbfcf7;
  font-size: 22rpx;
  font-weight: 500;
}
.printer-connect-btn::after,
.retry-preview-btn::after {
  border: none;
}
.printer-picker {
  margin-bottom: 20rpx;
  padding: 16rpx 20rpx;
  border-radius: 18rpx;
  background: #f9fbf8;
  border: 1rpx solid #dde5da;
}
.printer-picker-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 12rpx;
}
.printer-picker-title {
  font-size: 24rpx;
  font-weight: 600;
  color: #1e3a2f;
}
.printer-picker-close {
  font-size: 24rpx;
  color: #4b5b51;
}
.printer-option {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12rpx;
  padding: 14rpx 0;
  border-top: 1rpx solid #edf1ec;
}
.printer-option-main {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 6rpx;
}
.printer-option-top {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8rpx;
}
.printer-option-name {
  font-size: 26rpx;
  color: #1e3a2f;
  font-weight: 500;
}
.printer-slot-badge {
  font-size: 20rpx;
  padding: 2rpx 10rpx;
  border-radius: 8rpx;
  background: #e6f2eb;
  color: #1e6b3b;
}
.printer-slot-badge.warn {
  background: #fdf0dd;
  color: #a15c13;
}
.printer-option-sub {
  font-size: 21rpx;
  color: #6b776e;
}
.printer-option-actions {
  display: flex;
  align-items: center;
  gap: 14rpx;
  flex-shrink: 0;
}
.printer-option-rename-btn {
  margin: 0;
  padding: 0 18rpx;
  height: 48rpx;
  line-height: 48rpx;
  font-size: 22rpx;
  color: #1e3a2f;
  background: #edf4ef;
  border-radius: 999rpx;
  border: none;
}
.printer-option-rename-btn::after {
  border: none;
}
.printer-option-go {
  font-size: 24rpx;
  color: #1e3a2f;
  font-weight: 600;
  flex-shrink: 0;
}
.label-preview-box {
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20rpx;
  margin-bottom: 22rpx;
  border-radius: 20rpx;
  background: #f1f4ee;
  border: 1rpx dashed #cbd7cf;
  min-height: 360rpx;
}
.label-preview-img {
  width: 240rpx;
  height: 360rpx;
  border-radius: 12rpx;
  background: #fff;
  box-shadow: 0 8rpx 20rpx rgba(30, 58, 47, 0.14);
}
.label-preview-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 16rpx;
  font-size: 24rpx;
  color: #4b5b51;
}
.label-preview-err {
  color: #a63a31;
  text-align: center;
}
.retry-preview-btn {
  height: 60rpx;
  line-height: 60rpx;
  padding: 0 28rpx;
  border-radius: 999rpx;
  background: #1e3a2f;
  color: #fbfcf7;
  font-size: 24rpx;
}
.copies-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-top: 20rpx;
}
.copies-stepper {
  display: flex;
  align-items: center;
  gap: 18rpx;
}
.step-btn {
  width: 60rpx;
  height: 60rpx;
  line-height: 60rpx;
  text-align: center;
  border-radius: 14rpx;
  background: #e8f2ec;
  color: #1e3a2f;
  font-size: 32rpx;
  font-weight: 600;
}
.step-btn.disabled {
  opacity: 0.45;
}
.copies-val {
  min-width: 72rpx;
  text-align: center;
  font-size: 28rpx;
  font-weight: 600;
  color: #1e3a2f;
}
.rename-modal-mask {
  position: fixed;
  inset: 0;
  background-color: rgba(20, 26, 22, 0.55);
  z-index: 1500;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 40rpx;
}
.rename-modal-card {
  width: 100%;
  max-width: 620rpx;
  background-color: #fbfcf7;
  border-radius: 20rpx;
  padding: 36rpx 32rpx 28rpx;
  box-sizing: border-box;
}
.rename-modal-title {
  font-size: 32rpx;
  font-weight: 700;
  color: #1e3a2f;
}
.rename-modal-sub {
  display: block;
  margin-top: 10rpx;
  font-size: 24rpx;
  color: #6b6653;
  line-height: 1.5;
}
.rename-modal-input {
  margin-top: 24rpx;
  height: 80rpx;
  padding: 0 24rpx;
  border-radius: 12rpx;
  border: 2rpx solid #d7dcc4;
  background-color: #ffffff;
  font-size: 28rpx;
  color: #26261f;
}
.rename-modal-actions {
  margin-top: 28rpx;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16rpx;
}
.rename-right-btns {
  display: flex;
  align-items: center;
  gap: 14rpx;
  margin-left: auto;
}
.rename-unbind-btn {
  padding: 0 18rpx;
  height: 68rpx;
  line-height: 68rpx;
  font-size: 24rpx;
  color: #b43c2c;
  background-color: transparent;
  border: none;
  margin: 0;
}
.rename-cancel-btn {
  padding: 0 28rpx;
  height: 68rpx;
  line-height: 68rpx;
  font-size: 26rpx;
  color: #6b6653;
  background-color: #eef1e2;
  border: none;
  border-radius: 10rpx;
  margin: 0;
}
.rename-save-btn {
  padding: 0 32rpx;
  height: 68rpx;
  line-height: 68rpx;
  font-size: 26rpx;
  color: #f3eddd;
  background-color: #1e3a2f;
  border: none;
  border-radius: 10rpx;
  margin: 0;
}
</style>
