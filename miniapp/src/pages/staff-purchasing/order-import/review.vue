<template>
  <view class="review-page" :class="{ 'manual-review': manualMode }">
    <view v-if="loading" class="loading">加载中...</view>

    <template v-else-if="loaded && imports.length === 0">
      <view class="empty">
        <text class="empty-title">{{ manualMode ? '这笔手填记录没找到' : '还没有识别记录' }}</text>
        <text class="empty-desc">{{ manualMode ? '可能已经保存或放弃，回补货页看看。' : orderShotHint }}</text>
        <button v-if="pageMode !== 'replenishment'" class="primary-btn empty-btn" :loading="importing" @tap="pickMore">
          选择订单截图
        </button>
        <button v-else class="primary-btn empty-btn" @tap="goBack">
          返回补货
        </button>
        <text class="retry-link" @tap="load">重新加载</text>
      </view>
    </template>

    <!-- 手填：只回答三个问题（2026-11-18） -->
    <template v-else-if="manualMode">
      <view v-if="activeImport" class="manual-page">
        <view class="manual-card">
          <view class="manual-row" @tap="changeChannel">
            <text class="manual-label">在哪买的</text>
            <view class="manual-value">
              <text v-if="activeImport.channel" class="manual-tag">{{ formatChannelLabel(activeImport.channel) }}</text>
              <text v-else class="manual-missing">选一个</text>
              <text class="manual-chev">›</text>
            </view>
          </view>
          <picker
            mode="date"
            :value="manualOrderDate"
            :end="manualToday"
            @change="onManualDateChange"
          >
            <view class="manual-row">
              <text class="manual-label">哪天买的</text>
              <view class="manual-value">
                <text>{{ manualOrderDateLabel }}</text>
                <text class="manual-chev">›</text>
              </view>
            </view>
          </picker>
        </view>

        <view class="manual-card">
          <view class="manual-card-head">
            <text class="manual-card-title">买了什么</text>
            <text class="manual-card-count">{{ manualLines.length }} 项</text>
          </view>

          <view v-if="manualLines.length === 0" class="manual-empty">
            <text class="manual-empty-title">还没有商品</text>
            <text class="manual-empty-hint">{{ activeImport.channel ? '点下面加第一项' : '先选在哪买的，再加第一项' }}</text>
          </view>

          <view
            v-for="line in manualLines"
            :key="line.id"
            class="manual-item"
            @tap="openEdit(line)"
          >
            <view class="manual-item-main">
              <text class="manual-item-name">{{ line.rawName }}</text>
              <text class="manual-item-meta">{{ manualLineMeta(line) }}</text>
            </view>
            <view class="manual-item-right">
              <text class="manual-item-amount">¥{{ money(line.lineTotal) }}</text>
              <text class="manual-item-calc">
                {{ formatQuantity(line.qty) }}{{ line.unit || '' }} × ¥{{ money(line.unitPrice) }}
              </text>
            </view>
          </view>

          <view class="manual-add" @tap="manualAddLine">
            <text>{{ manualLines.length === 0 ? '＋ 加第一项' : '＋ 再加一项' }}</text>
          </view>
        </view>

        <view class="manual-card">
          <view class="manual-card-head">
            <text class="manual-card-title">花了多少</text>
            <text class="manual-card-edit" @tap="openFeeEdit">填 / 改 ›</text>
          </view>
          <view class="manual-money-row">
            <text class="manual-money-k">商品合计</text>
            <text class="manual-money-v">¥{{ money(manualGoodsTotal) }}</text>
          </view>
          <view class="manual-money-row" @tap="openFeeEdit">
            <text class="manual-money-k">实付</text>
            <text v-if="manualPaid === null" class="manual-money-v missing">还没填 ›</text>
            <text v-else class="manual-money-v">¥{{ money(manualPaid) }}</text>
          </view>
          <view class="manual-money-row" @tap="openFeeEdit">
            <text class="manual-money-k">运费 / 包装费</text>
            <text class="manual-money-v muted">{{ manualFeeText }}</text>
          </view>
          <view class="manual-money-row total">
            <text class="manual-money-k">可报销</text>
            <text v-if="manualReimbursement === null" class="manual-money-v muted">—</text>
            <text v-else class="manual-money-v reimburse">¥{{ money(manualReimbursement) }}</text>
          </view>
          <text v-if="manualFeeGapText" class="manual-money-note">{{ manualFeeGapText }}</text>
        </view>

        <text class="manual-discard" @tap="discardActive">放弃这次填写</text>
      </view>

      <view v-else class="empty">
        <text class="empty-title">这笔手填记录没找到</text>
        <text class="empty-desc">可能已经保存或放弃，回补货页看看。</text>
        <button class="primary-btn empty-btn" @tap="goBack">返回补货</button>
        <text class="retry-link" @tap="load">重新加载</text>
      </view>

      <view v-if="activeImport" class="manual-footer">
        <text v-if="manualReasonText" class="manual-reason">{{ manualReasonText }}</text>
        <button
          class="manual-save"
          :class="{ disabled: !manualCanSave || submitting }"
          :disabled="!manualCanSave || submitting"
          :loading="submitting"
          @tap="submit"
        >
          保存补货记录
        </button>
        <text class="manual-helper">保存后先进「在途」，到货点「已到货」才进库存。</text>
      </view>
    </template>

    <!-- AI 核对（保持原样） -->
    <template v-else>
      <view class="tabs-row">
        <scroll-view scroll-x class="tabs" :show-scrollbar="false">
          <view
            v-for="(item, index) in imports"
            :key="item.id"
            class="tab"
            :class="{ active: index === activeIndex }"
            @tap="selectOrder(index)"
          >
            <view class="tab-main">
              <text class="tab-channel" :class="{ missing: !item.channel }">
                {{ item.channel || '渠道待确认' }} · {{ formatShortDate(item.orderTime) }}
              </text>
              <text class="tab-amount">¥{{ money(item.paid ?? item.subtotal) }}</text>
              <text class="tab-state">{{ tabState(item) }}</text>
            </view>
            <image
              v-if="item.imageUrls && item.imageUrls.length > 0"
              class="tab-thumb"
              :src="item.imageUrls[0]"
              mode="aspectFill"
              @tap.stop="previewOriginal(item)"
            />
          </view>
        </scroll-view>

        <!-- 再传一笔：钉在订单卡片这一行的最右边，卡片横向滚动时它不动 -->
        <view
          v-if="pageMode !== 'replenishment'"
          class="side-add"
          :class="{ busy: importing }"
          hover-class="side-add-hover"
          :hover-stay-time="80"
          @tap="pickMore"
        >
          <text class="side-add-plus">{{ importing ? '…' : '＋' }}</text>
        </view>
      </view>

      <view v-if="activeImport" class="summary">
        <view class="summary-cell">
          <text class="summary-k">实付</text>
          <text class="summary-v" :class="{ warn: activeImport.paid === null }">{{ paidText }}</text>
        </view>
        <view class="summary-cell">
          <text class="summary-k">明细合计</text>
          <text class="summary-v">¥{{ money(reconcileAmount) }}</text>
        </view>
        <view class="summary-cell">
          <text class="summary-k">个人采购</text>
          <text class="summary-v">{{ activeSummary.personalAmount > 0 ? '¥' + money(activeSummary.personalAmount) : '—' }}</text>
        </view>
        <view class="summary-cell">
          <text class="summary-k">可报销</text>
          <text class="summary-v">{{ reimbursementPreview }}</text>
        </view>
        <view class="summary-cell">
          <text class="summary-k">待处理</text>
          <text v-if="!activeImport.channel" class="summary-v warn">先定渠道</text>
          <text v-else class="summary-v" :class="{ warn: pendingLineCount > 0 }">{{ pendingLineCount }} 行</text>
        </view>
        <view class="summary-cell">
          <text class="summary-k">差额</text>
          <text class="summary-v" :class="{ warn: feeGapWarn }">{{ feeGapText }}</text>
        </view>
      </view>

      <view v-if="activeImport" class="meta-row">
        <text class="meta-text">共 {{ activeImport.lines.length }} 行 · {{ amountStateText }}</text>
        <text class="meta-channel" :class="{ missing: !activeImport.channel }" @tap="changeChannel">
          {{ activeImport.channel ? '渠道 ' + activeImport.channel : '渠道待确认' }} ›
        </text>
      </view>

      <view v-if="activeImport" class="order-info-row" @tap="openOrderInfo">
        <text class="order-info-text">{{ orderInfoText(activeImport) }}</text>
        <text class="order-info-edit">改 ›</text>
      </view>

      <!--
        渠道是商品匹配的门禁：渠道没确认之前，先别让员工一行行去选商品。
        2026-11-05：AI 认不出渠道时不再落「其他」，而是留空并在这里先问一句。
      -->
      <view v-if="activeImport && !activeImport.channel" class="channel-gate">
        <text class="channel-gate-title">这笔订单还没确认渠道</text>
        <text class="channel-gate-desc">
          商品按渠道匹配；选定后会重新匹配还没改过的行。
        </text>
        <button class="channel-gate-btn" @tap="changeChannel">选在哪买的</button>
        <text v-if="activeImport.aiChannelGuess" class="channel-gate-hint">
          模型看截图写的是「{{ activeImport.aiChannelGuess }}」，但渠道清单里没有这一项。
        </text>
        <text class="channel-gate-hint">没有这个渠道？让管理员在后台加。</text>
      </view>

      <view v-if="activeAllPersonal" class="warn-banner">
        <text class="warn-line">这一笔全是个人商品，不用记补货。</text>
        <text class="warn-action" @tap="discardActive">放弃这一笔 ›</text>
      </view>

      <view v-if="activeImport && activeIncompleteNotice" class="warn-banner">
        <text class="warn-line">{{ activeIncompleteNotice }}</text>
      </view>

      <view v-if="activeImport" class="lines">
        <view
          v-for="line in activeImport.lines"
          :key="line.id"
          class="line"
          @tap="openEdit(line)"
        >
          <view class="line-main">
            <text class="line-name">{{ line.rawName }}</text>
            <text class="line-meta">
              {{ line.qty ?? '-' }}{{ line.unit || '' }} × ¥{{ money(line.unitPrice) }}
              <text v-if="line.editedByUser" class="edited"> · 已改动</text>
            </text>
            <text v-if="packagingTextOf(line)" class="line-packaging">
              商品规格：{{ packagingTextOf(line) }}
            </text>
            <text v-if="lineSpecNotice(line) && line.spec" class="line-spec">
              截图规格：{{ line.spec }}
            </text>
            <text v-if="lineSpecNotice(line)" class="line-spec-warn">
              {{ lineSpecNotice(line) }}
            </text>
          </view>
          <text class="line-amount">¥{{ money(line.lineTotal) }}</text>
          <text class="state" :class="stateClass(line)">{{ stateText(line) }}</text>
          <text class="chev">›</text>
        </view>
      </view>

      <view
        v-if="activeImport && pageMode === 'replenishment'"
        class="manual-line-add"
        @tap="openNewLine"
      >
        <text>＋ 手动加一行</text>
      </view>

      <!-- 费用：商品小计 + 运费 + 包装费 = 实付（运费/包装费可人工修正） -->
      <view v-if="feeSummary" class="fees">
        <view class="fees-head">
          <text class="fees-title">费用</text>
          <text class="fees-action" @tap="openFeeEdit">
            {{ feesEdited ? '已改 · 再改 ›' : '改金额 ›' }}
          </text>
        </view>
        <view class="fee-row">
          <text class="fee-k">商品小计（{{ activeImport?.lines.length ?? 0 }} 行）</text>
          <text class="fee-v">¥{{ money(feeSummary.lineSum) }}</text>
        </view>
        <view class="fee-row tap" @tap="openFeeEdit">
          <text class="fee-k">运费</text>
          <text v-if="feeSummary.shipping === null" class="fee-v missing">未读到 · 补填 ›</text>
          <text v-else class="fee-v">¥{{ money(feeSummary.shipping) }}</text>
        </view>
        <view class="fee-row tap" @tap="openFeeEdit">
          <text class="fee-k">包装费</text>
          <text v-if="feeSummary.packaging === null" class="fee-v missing">未读到 · 补填 ›</text>
          <text v-else class="fee-v">¥{{ money(feeSummary.packaging) }}</text>
        </view>
        <view class="fee-row total">
          <text class="fee-k">{{ activeImport?.paid === null ? '实付（未读到）' : '实付' }}</text>
          <text v-if="activeImport?.paid === null || activeImport?.paid === undefined" class="fee-v missing">
            未读到
          </text>
          <text v-else class="fee-v">¥{{ money(activeImport.paid) }}</text>
        </view>
        <text v-if="feesEdited" class="fee-origin">{{ feeOriginText }}</text>
        <!-- 只有要员工动手时才出现（缺运费/包装费、实付没读到、对不上）；对得上就不占地方 -->
        <view v-if="feeCheckWarn" class="fee-check">
          <text>{{ feeCheckText }}</text>
        </view>
      </view>

      <view class="footer">
        <button class="primary-btn" :disabled="!canConfirm || submitting" :loading="submitting" @tap="submit">
          {{ blockReason || (pageMode === 'replenishment' ? '保存补货记录' : '生成采购记录') }}
        </button>
        <!-- 按钮下方一行：左边「放弃」，右边「几笔订单 · 几条记录 + 金额」 -->
        <view class="footer-links">
          <text class="discard" @tap="discardActive">放弃这一笔</text>
          <view class="footer-total">
            <text class="footer-label">{{ footerLabel }}</text>
            <text class="footer-amount">¥{{ money(matchedAmount) }}</text>
          </view>
        </view>
      </view>
    </template>

    <!-- 修改一行（2026-11-05 改版：名字可改、数量单价并排、小计只核对） -->
    <view v-if="editing" class="sheet-mask" @tap="closeEdit()">
      <scroll-view scroll-y class="sheet-scroll" @tap.stop>
        <view class="sheet sheet-inner">
          <view class="sheet-grab"></view>

          <view v-if="manualMode" class="sheet-head manual-sheet-head">
            <text class="sheet-title">{{ editing?.isNew ? '加一项' : '改这一项' }}</text>
            <text class="sheet-sub">
              {{ editing?.isNew ? '先选商品，再填数量和单价' : '改完点保存' }}
            </text>
          </view>
          <view v-else class="sheet-head">
            <input
              v-model="editing.rawName"
              class="name-input"
              :class="{ compact: longName }"
              maxlength="80"
              confirm-type="done"
              placeholder="商品名"
              placeholder-class="name-placeholder"
            />
            <view class="personal-box">
              <text class="personal-label">个人采购</text>
              <switch
                class="personal-switch"
                :checked="editing.isPersonal"
                color="#2f6b4f"
                @change="onPersonalChange"
              />
            </view>
          </view>

          <view
            class="field sku-row"
            :class="{ tap: !editing.isPersonal, muted: editing.isPersonal }"
            @tap="openSkuPicker"
          >
            <text class="field-label">对应商品</text>
            <text v-if="editing.isPersonal" class="field-value muted-text">
              个人采购 · 不报销
            </text>
            <template v-else>
              <text class="field-value" :class="{ warn: !editing.skuName }">
                {{ editing.skuName || '还没选商品' }}
                <text v-if="editingSpecText" class="field-sub"> · {{ editingSpecText }}</text>
              </text>
              <text class="chev">›</text>
            </template>
          </view>

          <text v-if="!editing.isPersonal && editing.skuPackagingText" class="sheet-sku-packaging">
            商品规格：{{ editing.skuPackagingText }}
          </text>

          <view v-if="!manualMode && editingSpecWarning" class="spec-warn-box">
            <text class="spec-warn-text">{{ editingSpecWarning }}</text>
            <text class="spec-warn-action" @tap="goNewSku">新建这个规格 ›</text>
          </view>
          <view v-if="!manualMode && editingUnitWarning" class="spec-warn-box">
            <text class="spec-warn-text">{{ editingUnitWarning }}</text>
          </view>
          <text v-if="!manualMode && renameHint" class="rename-hint">{{ renameHint }}</text>

          <view class="amount-card">
            <view class="amount-grid">
              <view class="amount-cell">
                <text class="amount-label">数量</text>
                <view class="stepper">
                  <view class="step-btn" hover-class="step-btn-hover" @tap="stepQty(-1)">−</view>
                  <input
                    v-model="editing.qtyText"
                    type="digit"
                    class="step-input"
                    placeholder="1"
                  />
                  <view class="step-btn" hover-class="step-btn-hover" @tap="stepQty(1)">+</view>
                  <text class="unit-chip" @tap="openUnitPicker">{{ editing.unitText || '待定' }} ▾</text>
                </view>
              </view>
              <view class="amount-cell">
                <text class="amount-label">单价</text>
                <view class="price-line">
                  <text class="price-symbol">¥</text>
                  <input
                    v-model="editing.priceText"
                    type="digit"
                    class="price-input"
                    placeholder="0.00"
                  />
                </view>
              </view>
            </view>
            <view class="check-line" :class="{ bad: totalMismatch }">
              <text class="check-text">{{ checkText }}</text>
              <text v-if="totalMismatch" class="check-fix" @tap="alignToReceipt">按截图反算 ›</text>
              <text v-else-if="gramsText" class="check-grams">{{ gramsText }}</text>
            </view>
          </view>

          <text
            v-if="!editing.isNew"
            class="delete-line"
            @tap="deleteEditingLine"
          >
            删掉这一行
          </text>

          <view class="sheet-actions">
            <button class="ghost-btn" @tap="closeEdit()">取消</button>
            <button class="primary-btn" :loading="saving" @tap="saveEdit">{{ editing?.isNew ? '添加' : '保存' }}</button>
          </view>
        </view>
      </scroll-view>
    </view>

    <!-- 订单号 / 预计到货 -->
    <view v-if="orderInfoEditing" class="sheet-mask" @tap="orderInfoEditing = null">
      <view class="sheet" @tap.stop>
        <text class="sheet-title">订单信息</text>
        <text class="sheet-sub">订单号防重复记账，预计到货用于超期提醒。</text>
        <view class="field">
          <text class="field-label">订单号</text>
          <input
            v-model="orderInfoEditing.orderNoText"
            class="field-input"
            placeholder="选填"
            maxlength="40"
          />
        </view>
        <view class="field">
          <text class="field-label">预计到货</text>
          <input
            v-model="orderInfoEditing.expectedText"
            class="field-input"
            placeholder="YYYY-MM-DD"
            maxlength="10"
          />
        </view>
        <view class="sheet-actions">
          <button class="ghost-btn" @tap="orderInfoEditing = null">取消</button>
          <button class="primary-btn" :loading="orderInfoSaving" @tap="saveOrderInfo">保存</button>
        </view>
      </view>
    </view>

    <!-- 数量单位 -->
    <view v-if="unitPicking" class="sheet-mask" @tap="unitPicking = false">
      <view class="sheet" @tap.stop>
        <text class="sheet-title">数量单位</text>
        <text class="sheet-sub">
          克数按商品规格换算；单位要和商品一致。
        </text>
        <text v-if="unitMismatch" class="sheet-warn">{{ unitMismatchText }}</text>
        <view class="unit-grid">
          <view
            v-for="unit in unitOptions"
            :key="unit"
            class="unit-option"
            :class="{ active: editing && editing.unitText === unit }"
            @tap="chooseUnit(unit)"
          >{{ unit }}</view>
        </view>
      </view>
    </view>

    <!-- 改运费 / 包装费 -->
    <view v-if="feeEditing" class="sheet-mask" @tap="closeFeeEdit">
      <view class="sheet" @tap.stop>
        <text class="sheet-title">实付 / 运费 / 包装费</text>
        <text class="sheet-sub">
          {{ manualMode ? '实付按实际支付填；运费/包装费没有就留空。' : feeOriginText + '。可直接改，留空算没读到。' }}
        </text>

        <view class="field">
          <text class="field-label">实付</text>
          <input
            v-model="feeEditing.paidText"
            type="digit"
            class="field-input"
            placeholder="订单实际支付"
          />
        </view>
        <view class="field">
          <text class="field-label">运费</text>
          <input
            v-model="feeEditing.shippingText"
            type="digit"
            class="field-input"
            placeholder="0.00"
          />
        </view>
        <view class="field">
          <text class="field-label">包装费</text>
          <input
            v-model="feeEditing.packagingText"
            type="digit"
            class="field-input"
            placeholder="0.00"
          />
        </view>

        <text class="fee-gap-line">{{ feeEditPreview }}</text>

        <view class="warn-banner small">
          <text>实付和费用按整单算，不摊到商品行。</text>
        </view>

        <view class="sheet-actions">
          <button class="ghost-btn" @tap="closeFeeEdit">取消</button>
          <button class="primary-btn" :loading="feeSaving" @tap="saveFeeEdit">保存</button>
        </view>
      </view>
    </view>

    <!-- 选渠道（唯一来源：平台选项字典 purchase_channel） -->
    <view v-if="channelPicking" class="sheet-mask" @tap="closeChannelPicker">
      <view class="sheet" @tap.stop>
        <text class="sheet-title">这笔是在哪买的？</text>
        <text class="sheet-sub">
          {{ manualMode ? '选完就继续加商品；清单由管理员在后台维护。' : '渠道决定自动匹配哪一家的采购商品；清单由管理员在后台维护。' }}
        </text>
        <scroll-view scroll-y class="picker-list">
          <view
            v-for="channel in channelOptions"
            :key="channel"
            class="picker-row"
            @tap="chooseChannel(channel)"
          >
            <text class="picker-name">{{ formatChannelLabel(channel) }}</text>
            <text v-if="activeImport && activeImport.channel === channel" class="picker-go">当前</text>
          </view>
          <view v-if="channelOptions.length === 0" class="picker-row">
            <text class="picker-sub">渠道清单没加载出来，请检查网络后重试</text>
          </view>
        </scroll-view>
        <text v-if="channelOptions.length > 0" class="channel-tip">
          清单里没有？让管理员在后台「平台选项 → 采购渠道」里加一项。
        </text>
      </view>
    </view>

    <!-- 选商品：左选原料、右选商品（2026-11-05 晚按老板意见改二级联动） -->
    <view v-if="pickerMode !== 'none'" class="sheet-mask" @tap="closePicker">
      <view class="sheet" @tap.stop>
        <text class="sheet-title">选择采购商品</text>

        <!-- 正在给哪一行选：截图里那串字 + 截图规格/金额，免得弹出来就忘了在配什么 -->
        <view class="picker-context">
          <view class="picker-context-head">
            <text class="picker-context-label">{{ manualMode ? '正在给这一项选商品' : '正在匹配' }}</text>
            <text class="picker-context-name">{{ editing?.rawName || '这一行' }}</text>
          </view>
          <text v-if="pickerContextMeta" class="picker-context-meta">{{ pickerContextMeta }}</text>
          <text v-if="pickerOrderChannel" class="picker-channel-tag">
            这笔在 {{ pickerOrderChannel }} · 只显示这一家的商品
          </text>
        </view>

        <view class="picker-search-wrap">
          <input
            v-model="skuSearch"
            class="picker-search"
            placeholder="搜原料或商品名"
            confirm-type="search"
          />
          <text v-if="skuSearch" class="picker-search-clear" @tap="skuSearch = ''">清空</text>
        </view>

        <!-- 搜了字：平铺结果，一屏看完 -->
        <scroll-view v-if="skuSearch" scroll-y class="picker-list">
          <view v-if="searchSkuLoading" class="picker-row">
            <text class="picker-sub">正在加载原料/商品…</text>
          </view>
          <view
            v-for="option in filteredSkuOptions"
            :key="option.id"
            class="picker-row"
            @tap="chooseSku(option)"
          >
            <view class="picker-main">
              <text class="picker-name">
                {{ option.name }}
                <text v-if="extraSpecOf(option.name, option.productModel)" class="picker-model">
                  {{ extraSpecOf(option.name, option.productModel) }}
                </text>
              </text>
              <text v-if="option.packagingText" class="picker-packaging">
                {{ option.packagingText }}
              </text>
              <text class="picker-sub">{{ option.ingredientName }}</text>
            </view>
            <text v-if="option.id === editing?.procurementSkuId" class="picker-current">当前</text>
            <text v-else class="picker-go">选择</text>
          </view>
          <view
            v-for="ingredient in searchEmptyIngredients"
            :key="'empty-' + ingredient.ingredientId"
            class="picker-row"
          >
            <view class="picker-main">
              <text class="picker-name">{{ ingredient.ingredientName }}</text>
              <text class="picker-sub">这个渠道下还没有商品</text>
            </view>
            <text
              class="picker-go"
              @tap.stop="goNewSkuForIngredient(ingredient.ingredientId)"
            >新建</text>
          </view>
          <view v-if="catalogError && ingredientOptions.length === 0" class="picker-row">
            <text class="picker-sub">原料没加载出来：{{ catalogError }}</text>
            <text class="picker-go" @tap.stop="loadCatalog">重试</text>
          </view>
          <view v-if="searchNoResult" class="picker-row">
            <text class="picker-sub">
              没找到「{{ skuSearch }}」；原料库里没有这个原料，或者商品没加载出来，检查网络后再试。
            </text>
          </view>
          <view
            v-if="pickerIngredientId && !searchNoResult && !searchSkuLoading"
            class="picker-create"
            @tap="goNewSku"
          >
            <view class="picker-create-main">
              <text class="picker-create-plus">+</text>
              <text class="picker-create-name">新建采购商品</text>
            </view>
            <text class="picker-create-go">去新建 ›</text>
          </view>
        </scroll-view>

        <!-- 没搜字：左边原料、右边商品 -->
        <view v-else class="cascade">
          <scroll-view scroll-y class="cascade-left" :scroll-into-view="pickerIngredientAnchor">
            <view v-if="catalogLoading && pickerIngredients.length === 0" class="cascade-empty">
              <text>正在加载原料…</text>
            </view>
            <view v-else-if="catalogError && pickerIngredients.length === 0" class="cascade-empty">
              <text>原料没加载出来</text>
              <text class="cascade-empty-hint" @tap="loadCatalog">点这里重试</text>
            </view>
            <view
              v-for="ingredient in pickerIngredients"
              :id="'ing-' + ingredient.ingredientId"
              :key="ingredient.ingredientId"
              class="cascade-item"
              :class="{ active: ingredient.ingredientId === pickerIngredientId }"
              @tap="selectPickerIngredient(ingredient.ingredientId)"
            >
              <text class="cascade-name">{{ ingredient.ingredientName }}</text>
              <text class="cascade-count" :class="{ zero: ingredient.loaded && ingredient.skus.length === 0 }">
                {{ ingredient.loaded ? ingredient.skus.length : '…' }}
              </text>
            </view>
          </scroll-view>

          <scroll-view scroll-y class="cascade-right">
            <view v-if="!pickerIngredientId" class="cascade-empty">
              <text>左边选一个原料</text>
            </view>
            <view v-else-if="pickerIngredientLoading" class="cascade-empty">
              <text>正在加载商品…</text>
            </view>
            <template v-else>
              <view
                v-for="option in pickerSkuOptions"
                :key="option.id"
                class="picker-row"
                @tap="chooseSku(option)"
              >
                <view class="picker-main">
                  <text class="picker-name">
                    {{ option.name }}
                    <text v-if="extraSpecOf(option.name, option.productModel)" class="picker-model">
                      {{ extraSpecOf(option.name, option.productModel) }}
                    </text>
                  </text>
                  <text v-if="option.packagingText" class="picker-packaging">
                    {{ option.packagingText }}
                  </text>
                  <text v-if="option.purchaseChannel" class="picker-sub">{{ option.purchaseChannel }}</text>
                </view>
                <text v-if="option.id === editing?.procurementSkuId" class="picker-current">当前</text>
                <text v-else class="picker-go">选择</text>
              </view>
              <view v-if="pickerSkuOptions.length === 0" class="cascade-empty">
                <text>「{{ pickerOrderChannel }}」这个渠道下还没有采购商品</text>
                <text class="cascade-empty-hint">
                  在别家买的不要挂到这笔上，重建一个属于这个渠道的商品更准。
                </text>
              </view>
              <view v-if="pickerIngredientId" class="picker-create" @tap="goNewSku">
                <view class="picker-create-main">
                  <text class="picker-create-plus">+</text>
                  <text class="picker-create-name">新建采购商品</text>
                </view>
                <text class="picker-create-go">去新建 ›</text>
              </view>
            </template>
          </scroll-view>
        </view>
      </view>
    </view>
  </view>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { onHide, onLoad, onShow, onUnload } from '@dcloudio/uni-app';
import {
  confirmOrderImports,
  discardOrderImport,
  deleteOrderImportLine,
  extractProcurementSkuOptions,
  getOrderImports,
  getPurchaseChannels,
  getPurchaseChannelOptions,
  getPurchaseListDetail,
  getStockPurchaseIngredients,
  getIngredientProcurementSkus,
  findDuplicateReplenishmentOrder,
  createOrderImportLine,
  saveReplenishmentRecord,
  updateOrderImport,
  updateOrderImportLine,
} from '../api/purchasing';
import type { OrderImportLineView, OrderImportView } from '../api/purchasing';
import {
  ORDER_SHOT_HINT,
  chooseOrderShots,
  importOrderShots,
} from './import-flow';
import { orderImportIncompleteNotice } from '../../../utils/order-import-check';
import { sortPurchaseItemsForDisplay } from '../food-category-order';
import { firstBlockedImport } from '../../../utils/order-import-block';
import {
  isSpecMismatch,
  specWarningText,
  unitWarningText,
} from '../../../utils/order-import-spec';
import { keepSkuForChannel } from '../../../utils/purchase-channel';
import {
  buildSkuCreateQuery,
  canAutoMatchSku,
  isSkuCreatedFor,
} from '../procurement-sku-event';
import {
  IMPORT_FEE_TOLERANCE,
  feeStatusText,
  isFeeGapOff,
  summarizeOrderImportFees,
} from '../../../utils/order-import-fees';

interface IngredientOption {
  ingredientId: string;
  ingredientName: string;
  baseUnit: string;
  /** 这个原料的采购商品是否已经全量拉过（没拉过时列表上的数字是推荐项的，不能当真） */
  loaded: boolean;
  skus: Array<{
    id: string;
    name: string;
    productModel?: string | null;
    /** 包装层级原文（2026-11-11）：1 箱 = 4 层 × 30 枚 × 53 克 */
    packagingText?: string | null;
    purchaseChannel?: string | null;
    purchaseUnit?: string | null;
    purchaseToBaseRatio?: number | null;
  }>;
}

const listId = ref('');
const listIds = ref<string[]>([]);
const pageMode = ref<'order-demand' | 'replenishment'>('order-demand');
const manualMode = ref(false);
/** 手填：加第一项时先把渠道问清楚，选完直接接着加 */
const pendingAddAfterChannel = ref(false);
const catalogIngredients = ref<any[]>([]);
/** 原料目录加载状态：抽屉里要能区分「正在加载」和「真的没有」 */
const catalogLoading = ref(false);
const catalogError = ref('');
/** 搜索 debounce 期间也算加载中，别先闪「没找到」 */
const searchPending = ref(false);
const skuOverrides = ref<Record<string, IngredientOption['skus']>>({});
const loadingSkuIngredients = new Set<string>();
/** 正在拉某原料全部商品的原料 id（给选商品抽屉显示「正在加载」，不用假空态） */
const loadingSkuIds = ref<string[]>([]);
const loading = ref(true);
const loaded = ref(false);
const submitted = ref(false);
const list = ref<any>(null);
const imports = ref<OrderImportView[]>([]);
const activeIndex = ref(0);
const editing = ref<any>(null);
const pickerMode = ref<'none' | 'sku'>('none');
const unitPicking = ref(false);
const skuSearch = ref('');
/** 二级选择里当前停在哪个原料 */
const pickerIngredientId = ref('');
/** 选择器刚关掉的时刻：防那一枪继续穿透到下面的蒙层，把整个抽屉关掉 */
let pickerClosedAt = 0;
let sheetOpenedAt = 0;
/**
 * 数量单位（2026-11-11 起只有一处来源：采购商品自己的采购单位）。
 *
 * 以前这里是**第三份**写死的清单（袋/盒/份/包/瓶/个/组/罐），和商品字典、
 * 后端白名单都不是一套。现在单位必须跟商品走 —— 散称的「斤/克」也是商品单位，
 * 不是另开一条免商品的路；单位对不上，克数就不成立。
 */
const unitOptions = computed(() => {
  const skuUnit = String(editing.value?.skuPurchaseUnit || '').trim();
  // 采购记录必须挂商品：单位以商品的采购单位为准。
  // 散称的「斤/克」不是另开一条免商品的路，而是商品本身就按斤/克卖。
  const list = skuUnit ? [skuUnit] : [];
  const current = String(editing.value?.unitText || '').trim();
  // 「件」是识别时的占位，不是可选项：只列商品真正的单位。
  if (current && current !== '件' && !list.includes(current)) {
    return [current, ...list];
  }
  return list;
});

/**
 * 这行的数量单位和商品单位是否一致。
 *
 * 不一致时**克数根本不成立**（后端会直接把生成拦下来），所以页面不能再显示
 * 一个看起来很确定的"≈ 15000g"，那等于把错的数字包装成对的。
 */
const unitMismatch = computed(() => {
  const current = editing.value;
  const lineUnit = String(current?.unitText || '').trim();
  const skuUnit = String(current?.skuPurchaseUnit || '').trim();
  if (!current || current.isPersonal || !lineUnit || !skuUnit) return false;
  return lineUnit !== skuUnit;
});

/** 「件」/空 = 识别时没定单位；保存时后端会按商品单位落库，不拦人 */
const unitPlaceholder = computed(() => {
  const current = String(editing.value?.unitText || '').trim();
  return current === '' || current === '件';
});

const unitMismatchText = computed(() => {
  if (!unitMismatch.value) return '';
  const skuUnit = String(editing.value?.skuPurchaseUnit || '').trim();
  if (unitPlaceholder.value) {
    return `这行识别时没定按什么卖，保存时按商品的「${skuUnit}」记；也可以直接选它。`;
  }
  return (
    `这行写的是「${editing.value?.unitText}」，商品单位是「${skuUnit}」；` +
    '保存会被拦下，改回商品单位或换个商品。'
  );
});
/** 渠道清单：唯一来源是后台字典 purchase_channel，页面不写死 */
const channelOptions = ref<string[]>([]);
const channelLabelMap = ref<Record<string, string>>({});
const formatChannelLabel = (code?: string | null) => {
  const key = String(code || '').trim();
  if (!key) return '';
  return channelLabelMap.value[key] || key;
};
const channelPicking = ref(false);
const saving = ref(false);
const submitting = ref(false);
const orderInfoEditing = ref<{
  orderNoText: string;
  expectedText: string;
} | null>(null);
const orderInfoSaving = ref(false);
const feeEditing = ref<{
  paidText: string;
  shippingText: string;
  packagingText: string;
} | null>(null);
const feeSaving = ref(false);
const importing = ref(false);
const orderShotHint = ORDER_SHOT_HINT;
let loadedOnce = false;
/** 从详情页刚识别完进来时，直接落到最新那笔 */
let focusLastOnce = false;

/**
 * 从本页「新建采购商品」建好的那条，回到本页后直接匹配到原来那一行（2026-11-07）。
 * 以前回来只是刷新一下，员工还得自己再点「匹配商品」去刚建的那一堆里翻。
 */
interface PendingSkuMatch {
  lineId: string;
  sku: {
    id: string;
    ingredientId: string;
    name: string;
    productModel?: string | null;
    packagingText?: string | null;
    purchaseChannel?: string | null;
    purchaseUnit?: string | null;
    purchaseToBaseRatio?: number | null;
  };
}
const pendingSkuMatch = ref<PendingSkuMatch | null>(null);
/** 这次新建是从哪一行点出去的（广播里没带 lineId 时兜底） */
let newSkuFromLineId = '';
/** 同一时刻只跑一次自动匹配：返回时 onShow 也会重新拉一遍 */
let applyingSkuMatch = false;
/** 页面被新建商品页压住时先攒着，回来再弹 */
let pendingSkuToast = '';
let pageVisible = false;

const activeImport = computed(() => imports.value[activeIndex.value] || null);
const activeSummary = computed(() => activeImport.value?.summary ?? emptySummary());
/** 只有模型说「可能没读全」才单独提示 */
const activeIncompleteNotice = computed(() =>
  activeImport.value
    ? orderImportIncompleteNotice({
        incomplete: activeImport.value.incomplete,
        incompleteReason: activeImport.value.incompleteReason ?? null,
      })
    : null,
);

/**
 * 费用区：商品小计 + 运费 + 包装费 = 实付。
 * 运费/包装费是订单级的，不摊到商品行、不和个人采购分摊（业务规则 R6/R10）。
 * 只有读到了「实付」才算差额；没读到就不猜，交给员工对照原图。
 */
const feeSummary = computed(() => {
  const item = activeImport.value;
  if (!item) return null;
  return summarizeOrderImportFees({
    lineTotals: item.lines.map((line) => line.lineTotal ?? null),
    shippingFee: item.shippingFee ?? null,
    packagingFee: item.packagingFee ?? null,
    paid: item.paid ?? null,
  });
});

/**
 * 顶部「核对金额」：商品行合计 + 运费 + 包装费（费用卡的合计），
 * 只用来和「凭证金额」对账。它包含个人采购——个人采购单独提示不报销。
 * 采购记录金额不含运费/包装，在底部单独展示，两个口径不要混。
 */
const reconcileAmount = computed(() => feeSummary.value?.expected ?? 0);

/** 运费/包装费被员工改过：和模型当初读到的不一样 */
const feesEdited = computed(() => {
  const item = activeImport.value;
  if (!item) return false;
  return (
    !sameAmount(item.shippingFee, item.aiShippingFee) ||
    !sameAmount(item.packagingFee, item.aiPackagingFee)
  );
});

const feeGapWarn = computed(() => isFeeGapOff(feeSummary.value?.gap ?? null));

const feeGapText = computed(() => {
  const gap = feeSummary.value?.gap;
  if (typeof gap !== 'number') return '—';
  if (Math.abs(gap) <= IMPORT_FEE_TOLERANCE) return '0.00';
  return `${gap > 0 ? '+' : '-'}${Math.abs(gap).toFixed(2)}`;
});

/** 「模型读到：运费 ¥2.00、包装费 未读到」——改过之后也要能看到原值 */
const feeOriginText = computed(() => {
  const item = activeImport.value;
  if (!item) return '';
  const shipping =
    item.aiShippingFee === null || item.aiShippingFee === undefined
      ? '未读到'
      : `¥${money(item.aiShippingFee)}`;
  const packaging =
    item.aiPackagingFee === null || item.aiPackagingFee === undefined
      ? '未读到'
      : `¥${money(item.aiPackagingFee)}`;
  return `模型读到：运费 ${shipping}、包装费 ${packaging}`;
});

/**
 * 费用区那句「合计说明」要不要出现（2026-11-05 改）。
 *
 * 只在**需要员工动手**时出现：运费/包装费没读到、实付没读到、或者合计和实付对不上。
 * 对得上的时候一个字都不说——顶部「差额 0.00」已经把话说完了，
 * 再挂一行绿底「和实付对得上」只是占地方。
 */
const feeCheckWarn = computed(() => {
  const summary = feeSummary.value;
  if (!summary) return false;
  if (summary.hasMissingFee) return true;
  if (typeof summary.gap !== 'number') return true;
  return Math.abs(summary.gap) > IMPORT_FEE_TOLERANCE;
});

const feeCheckText = computed(() => {
  const item = activeImport.value;
  const summary = feeSummary.value;
  if (!item || !summary) return '';
  if (!feeCheckWarn.value) return '';
  const missing = summary.hasMissingFee;
  const gap = summary.gap;

  if (gap === null) {
    return missing
      ? '运费或包装费没填（按 0 算），实付也没读到；对照原图补全。'
      : '实付没读到；先按商品金额核对。';
  }
  const diff = Math.abs(gap).toFixed(2);
  if (missing) {
    if (gap === 0) {
      return '运费或包装费没填（按 0 算），刚好等于实付；确认是不是本来就没有。';
    }
    return gap > 0
      ? `运费或包装费没填（按 0 算），实付还多 ¥${diff}；补上就平了。`
      : `运费或包装费没填（按 0 算），实付还少 ¥${diff}；对照原图核对。`;
  }
  return gap > 0
    ? `实付比合计多 ¥${diff}，可能有服务费；对照原图确认。`
    : `实付比合计少 ¥${diff}；对照原图核对。`;
});

/** 改费用时的实时预览：一眼看到改完还差多少 */
const feeEditPreview = computed(() => {
  const summary = feeSummary.value;
  const form = feeEditing.value;
  const item = activeImport.value;
  if (!summary || !form || !item) return '';
  const shipping = parseNumber(form.shippingText);
  const packaging = parseNumber(form.packagingText);
  const paid = form.paidText ? parseNumber(form.paidText) : item.paid;
  const expected = round2(summary.lineSum + (shipping ?? 0) + (packaging ?? 0));
  if (paid === null) {
    return manualMode.value
      ? `合计 ¥${money(expected)}（实付还没填）`
      : `合计 ¥${money(expected)}（实付未读到）`;
  }
  const gap = round2(paid - expected);
  if (Math.abs(gap) <= IMPORT_FEE_TOLERANCE) {
    return `合计 ¥${money(expected)} = 实付 ¥${money(paid)}`;
  }
  return `合计 ¥${money(expected)}，差 ¥${Math.abs(gap).toFixed(2)}`;
});

/** 这笔订单的渠道：选商品只列这一家的商品（渠道是商品的身份之一） */
const pickerOrderChannel = computed(() => activeImport.value?.channel || '');

const ingredientOptions = computed<IngredientOption[]>(() => {
  // 补货没有计划清单：从全库原料里选，商品只带「这笔渠道下」的推荐项。
  if (pageMode.value === 'replenishment' && catalogIngredients.value.length > 0) {
    return catalogIngredients.value.map((item) => {
      const fallback = item.procurementSkuId
        ? [
            {
              id: item.procurementSkuId,
              name: item.procurementSkuName || item.name,
              productModel: item.productModel || null,
              packagingText: (item as any).packagingText || null,
              purchaseChannel: item.purchaseChannel || null,
              purchaseUnit: item.purchaseUnit || null,
              purchaseToBaseRatio: item.purchaseToBaseRatio || null,
            },
          ]
        : [];
      // 打开某原料时按需拉全部商品；否则先用目录里的推荐项占位。
      const skus = skuOverrides.value[item.id] ?? fallback;
      return {
        ingredientId: item.id,
        ingredientName: item.name,
        baseUnit: item.baseUnit,
        // 没拉过全量时 fallback 只有一个推荐项，数字不能当真实商品数显示
        loaded: Boolean(skuOverrides.value[item.id]),
        skus: keepSkuForChannel(skus, pickerOrderChannel.value),
      };
    });
  }
  // 「匹配原料」抽屉列的是本次清单里的原料，顺序跟采购详情页一致：
  // 食材（按 CFCT 分类）→ 补剂 → 包装材料（2026-11-05 定）
  const items = sortPurchaseItemsForDisplay(list.value?.items || []);
  const seen = new Set<string>();
  const result: IngredientOption[] = [];
  for (const item of items) {
    const ingredientId = item.ingredientId || item.ingredient?.id;
    if (!ingredientId || seen.has(ingredientId)) continue;
    seen.add(ingredientId);
    const skus = extractProcurementSkuOptions(item).map((sku) => ({
      id: sku.id as string,
      name: sku.name,
      productModel: sku.productModel,
      packagingText: sku.packagingText ?? null,
      purchaseChannel: sku.purchaseChannel,
      purchaseUnit: sku.purchaseUnit ?? null,
      purchaseToBaseRatio:
        typeof sku.purchaseToBaseRatio === 'number' ? sku.purchaseToBaseRatio : null,
    }));
    result.push({
      ingredientId,
      ingredientName: item.ingredientName || item.ingredient?.name || '原料',
      baseUnit: item.ingredientBaseUnit || item.baseUnit || 'G',
      // 日采清单里带的商品就是这一单的全部候选，不存在“还没拉”的情况
      loaded: true,
      // 2026-11-06：每道原料下只留**这笔订单这个渠道**的采购商品。
      // 渠道是商品的身份之一（同一件东西在盒马和山姆是两个商品，包装/规格/价格都不同），
      // 以前把所有渠道的商品平铺出来，盒马的单子里混着农贸市场、山姆、沃尔玛，
      // 顺手一点就把记录挂到了别家的商品上。原料本身保留（同渠道没商品时还能去新建）。
      skus: keepSkuForChannel(skus, pickerOrderChannel.value),
    });
  }
  return result;
});
/**
 * 选商品：一次到位（2026-11-05）。
 * 以前是「先选原料、再选商品」两层，两个抽屉点下来还常看到「菠菜 / 菠菜」两行；
 * 现在直接把清单里的商品平铺出来，一行里带齐 商品名 + 规格 + 属于哪个原料。
 */
const skuPickerOptions = computed(() =>
  ingredientOptions.value.flatMap((ingredient) =>
    ingredient.skus.map((sku) => ({
      ...sku,
      ingredientId: ingredient.ingredientId,
      ingredientName: ingredient.ingredientName,
      baseUnit: ingredient.baseUnit,
    })),
  ),
);


/** 截图上的小计（模型当时读到的；员工改数量单价不会动它） */
const receiptTotal = computed<number | null>(() => {
  const value = editing.value?._origTotal;
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
});

/** 数量 × 单价：保存时用的就是它，不再让人手填小计 */
const editingTotal = computed<number | null>(() => {
  const qty = parseNumber(editing.value?.qtyText);
  const price = parseNumber(editing.value?.priceText);
  if (qty === null || price === null) return null;
  return Math.round(qty * price * 100) / 100;
});

const totalMismatch = computed(() => {
  const total = editingTotal.value;
  const receipt = receiptTotal.value;
  if (total === null || receipt === null) return false;
  return Math.abs(total - receipt) > IMPORT_FEE_TOLERANCE;
});

/**
 * 卡片底下那一行对账（2026-11-05 老板要求写清楚「比的是小计」）：
 *   一致 → 「小计 ¥99.80 · 与截图小计一致」
 *   不一致 → 「小计 ¥94.80 · 截图 ¥99.80，差 ¥5.00」
 */
const checkText = computed(() => {
  const total = editingTotal.value;
  if (total === null) return '填上数量和单价，这里自动核对小计';
  const receipt = receiptTotal.value;
  if (receipt === null) return `小计 ¥${money(total)}`;
  if (!totalMismatch.value) return `✓ 小计 ¥${money(total)} · 与截图小计一致`;
  const gap = Math.abs(round2(total - receipt));
  return `小计 ¥${money(total)} · 截图 ¥${money(receipt)}，差 ¥${money(gap)}`;
});

/** 「约 900g · 折合 ¥110.89/kg」：规格那一行删掉以后，靠它看克数有没有算错 */
const gramsText = computed(() => {
  const current = editing.value;
  if (!current || current.isPersonal) return '';
  if (unitMismatch.value) return '';
  const qty = parseNumber(current.qtyText);
  const ratio = Number(current.skuRatio);
  if (qty === null || !Number.isFinite(ratio) || ratio <= 0) return '';
  const base = round2(qty * ratio);
  const unit = String(current.baseUnit || 'G').toUpperCase() === 'ML' ? 'ml' : 'g';
  const total = editingTotal.value;
  if (total === null) return `≈ ${base}${unit}`;
  const per = round2(total / (base / 1000));
  return `≈ ${base}${unit} · 折合 ¥${money(per)}/${unit === 'ml' ? 'L' : 'kg'}`;
});

/**
 * 名字对不上时提前说清楚会发生什么（2026-11-05）：
 * 只有「认出来的」行才会在生成时同步商品名，靠原料推的行不动。
 * 这里的判断和后端一致（HIGH / 人工选过）；重名保护在生成时才查。
 */
const renameHint = computed(() => {
  const current = editing.value;
  if (!current || current.isPersonal) return '';
  if (!current.procurementSkuId || !current.skuName) return '';
  const name = String(current.rawName || '').trim();
  if (!name || name === current.skuName) return '';
  const trusted =
    current.confidence === 'HIGH' || current.matchSource === 'MANUAL';
  if (!trusted) return '';
  return `保存时商品名更新为「${name}」`;
});

/** 选商品弹窗顶部那行小字：截图规格 + 截图金额，用来判断该选哪个包装 */
const pickerContextMeta = computed(() => {
  const current = editing.value;
  if (!current) return '';
  const parts: string[] = [];
  if (current.spec) parts.push(`截图规格 ${current.spec}`);
  const total = receiptTotal.value;
  if (total !== null) parts.push(`截图小计 ¥${money(total)}`);
  return parts.join(' · ');
});

/** 左栏自动滚到「当前这行匹配的原料」，别让它在屏幕外 */
const pickerIngredientAnchor = computed(() =>
  pickerIngredientId.value ? `ing-${pickerIngredientId.value}` : '',
);

/** 左栏：本次清单里的原料 + 各有几个采购商品 */
const pickerIngredients = computed(() =>
  ingredientOptions.value.map((ingredient) => ({
    ingredientId: ingredient.ingredientId,
    ingredientName: ingredient.ingredientName,
    loaded: ingredient.loaded,
    skus: ingredient.skus,
  })),
);

/** 右栏：当前原料下的商品 */
const pickerSkuOptions = computed(() => {
  if (!pickerIngredientId.value) return [];
  const ingredient = ingredientOptions.value.find(
    (item) => item.ingredientId === pickerIngredientId.value,
  );
  if (!ingredient) return [];
  return ingredient.skus.map((sku) => ({
    ...sku,
    ingredientId: ingredient.ingredientId,
    ingredientName: ingredient.ingredientName,
    baseUnit: ingredient.baseUnit,
  }));
});

/** 选商品列表按关键字过滤（40 多个商品时滑起来太慢，2026-11-05） */
const filteredSkuOptions = computed(() => {
  const keyword = skuSearch.value.trim().toLowerCase();
  if (!keyword) return skuPickerOptions.value;
  return skuPickerOptions.value.filter((option) =>
    [option.name, option.ingredientName, option.productModel, option.purchaseChannel]
      .filter(Boolean)
      .some((text) => String(text).toLowerCase().includes(keyword)),
  );
});

/** 正在拉当前原料的全部商品：只有补货/手填才需要，日采的候选来自清单本身 */
const pickerIngredientLoading = computed(() => {
  if (pageMode.value !== 'replenishment') return false;
  if (!loadingSkuIds.value.includes(pickerIngredientId.value)) return false;
  const ingredient = ingredientOptions.value.find(
    (item) => item.ingredientId === pickerIngredientId.value,
  );
  return !ingredient || !ingredient.loaded;
});

/** 搜索中：debounce、原料目录加载、单原料商品加载，任一都算 */
const searchSkuLoading = computed(
  () =>
    searchPending.value ||
    catalogLoading.value ||
    loadingSkuIds.value.length > 0,
);

/**
 * 搜到的原料、本渠道一个商品都没有：给「新建」出口，而不是「没搜到」。
 * 只认已经拉过全量的原料 —— 没拉过时 skus 可能只是推荐项，不能据此判空。
 */
const searchEmptyIngredients = computed(() => {
  const keyword = skuSearch.value.trim().toLowerCase();
  if (!keyword) return [];
  return ingredientOptions.value.filter(
    (ingredient) =>
      ingredient.loaded &&
      ingredient.ingredientName.toLowerCase().includes(keyword) &&
      ingredient.skus.length === 0,
  );
});

const searchNoResult = computed(() => {
  const keyword = skuSearch.value.trim().toLowerCase();
  if (!keyword || searchSkuLoading.value) return false;
  // 原料目录没加载出来时，不能下「没找到」的结论，页面会给重试
  if (catalogError.value && ingredientOptions.value.length === 0) return false;
  return (
    filteredSkuOptions.value.length === 0 &&
    searchEmptyIngredients.value.length === 0
  );
});

/**
 * 搜原料名：把命中的原料的全部商品拉出来再过滤。
 * 以前只搜「已经装进抽屉的推荐商品」，某个原料的推荐项在别的渠道时，
 * 搜「猪心」什么都搜不到；现在至少命中原料就先拉这个原料的商品。
 *
 * 日采（order-demand）不跑这里：它的候选就是清单里的商品，本地过滤即可。
 */
async function runSkuSearch(rawKeyword: string) {
  const keyword = rawKeyword.trim().toLowerCase();
  if (!keyword) {
    searchPending.value = false;
    return;
  }
  if (pageMode.value !== 'replenishment') {
    searchPending.value = false;
    return;
  }
  if (catalogLoading.value) {
    searchPending.value = true;
    return;
  }
  if (catalogError.value && ingredientOptions.value.length === 0) {
    searchPending.value = false;
    return;
  }
  searchPending.value = true;
  try {
    const matches = ingredientOptions.value
      .filter((item) => item.ingredientName.toLowerCase().includes(keyword))
      .slice(0, 5);
    if (matches.length > 0) {
      pickerIngredientId.value = matches[0].ingredientId;
      await Promise.all(
        matches.map((item) => ensureSkusForIngredient(item.ingredientId)),
      );
      return;
    }
    // 搜的是商品名：命中已加载的商品时，把它的原料也拉全，能看到同原料的其它规格
    const skuMatch = skuPickerOptions.value.find((option) =>
      [option.name, option.productModel, option.purchaseChannel]
        .filter(Boolean)
        .some((text) => String(text).toLowerCase().includes(keyword)),
    );
    if (skuMatch?.ingredientId) {
      pickerIngredientId.value = skuMatch.ingredientId;
      await ensureSkusForIngredient(skuMatch.ingredientId);
    }
  } finally {
    searchPending.value = false;
  }
}

let searchTimer: ReturnType<typeof setTimeout> | null = null;
watch(skuSearch, (value) => {
  if (searchTimer) clearTimeout(searchTimer);
  const keyword = value.trim();
  if (!keyword) {
    searchPending.value = false;
    return;
  }
  // 日采的候选就在清单里，本地过滤；不要为它发请求、也不要显示加载态
  if (pageMode.value !== 'replenishment') {
    searchPending.value = false;
    return;
  }
  // 打字当下就算「搜索中」，别让 250ms 的 debounce 先闪一句「没找到」
  searchPending.value = true;
  searchTimer = setTimeout(() => {
    void runSkuSearch(keyword);
  }, 250);
});

/** 名字超过 12 个字就缩一号字，尽量一行看全 */
const longName = computed(() => String(editing.value?.rawName || '').length > 12);

const editingSpecText = computed(() => extraSpecOf(editing.value?.skuName, editing.value?.skuModel));

/**
 * 规格只在「名字里没写」的时候补在后面（2026-11-05）。
 * 商品名本身常带规格（「…鲑鱼块 1kg」），后面再挂一个 1000g 就是同一件事说两遍。
 */
function extraSpecOf(name: string | null | undefined, model: string | null | undefined): string {
  const modelText = String(model || '').trim();
  if (!modelText) return '';
  const nameKeys = specKeysOf(name);
  const modelKeys = specKeysOf(modelText);
  if (modelKeys.length > 0 && modelKeys.every((key) => nameKeys.includes(key))) return '';
  return modelText;
}

/** 「1kg」「约300g」「30枚」→ 归一成 1000g / 300g / 30u，用来判断是不是同一个规格 */
function specKeysOf(text: string | null | undefined): string[] {
  const keys: string[] = [];
  const pattern =
    /(\d+(?:\.\d+)?)\s*(kg|千克|公斤|g|克|ml|毫升|l|升|枚|个|只|片|粒|颗|条|块|支|根|份|包|袋|盒|瓶|罐|卷)/gi;
  let match: RegExpExecArray | null;
  const source = String(text || '');
  while ((match = pattern.exec(source)) !== null) {
    const amount = Number(match[1]);
    if (!Number.isFinite(amount)) continue;
    const unit = match[2].toLowerCase();
    if (['kg', '千克', '公斤'].includes(unit)) keys.push(`${Math.round(amount * 1000)}g`);
    else if (['g', '克'].includes(unit)) keys.push(`${Math.round(amount)}g`);
    else if (['l', '升'].includes(unit)) keys.push(`${Math.round(amount * 1000)}ml`);
    else if (['ml', '毫升'].includes(unit)) keys.push(`${Math.round(amount)}ml`);
    else keys.push(`${amount}u`);
  }
  return keys;
}

/** 有没有改过什么（关弹窗时用来提醒一下，别让员工白改一遍） */
const editDirty = computed(() => {
  const current = editing.value;
  if (!current) return false;
  return (
    String(current.rawName ?? '').trim() !== String(current.rawNameOrig ?? '').trim() ||
    String(current.qtyText ?? '') !== String(current._origQtyText ?? '') ||
    String(current.priceText ?? '') !== String(current._origPriceText ?? '') ||
    String(current.unitText ?? '') !== String(current.unitOrig ?? '') ||
    Boolean(current.isPersonal) !== Boolean(current.isPersonalOrig) ||
    String(current.procurementSkuId ?? '') !== String(current._origSkuId ?? '')
  );
});

/** 当前编辑行的商品规格（截图规格对不上时用来提示，不拦人） */
const editingSpecWarning = computed(() => {
  const current = editing.value;
  if (!current || current.isPersonal || !current.procurementSkuId) return null;
  return specWarningText(current.spec, current.skuModel);
});

/** 单位和商品对不上：数量按哪个单位算都说不清，必须在生成前看见 */
const editingUnitWarning = computed(() => {
  const current = editing.value;
  if (!current || current.isPersonal || !current.procurementSkuId) return null;
  return unitWarningText(current.unitText, current.skuPurchaseUnit);
});

function skuOf(line: OrderImportLineView): any | null {
  const ingredient = ingredientOptions.value.find(
    (item) => item.ingredientId === line.ingredientId,
  );
  return ingredient?.skus.find((item) => item.id === line.procurementSkuId) ?? null;
}

function skuModelFor(line: OrderImportLineView): string | null {
  return skuOf(line)?.productModel || '';
}

/** 已匹配商品的包装层级（1 箱 = 4 层 × 30 枚 × 53 克），没有就空 */
function packagingTextOf(line: OrderImportLineView): string {
  return String(skuOf(line)?.packagingText || '').trim();
}

/** 行上直接标出来：不用逐行点开才发现规格/单位对不上 */
function lineSpecNotice(line: OrderImportLineView): string {
  if (!line.procurementSkuId) return '';
  const sku = skuOf(line);
  const skuModel = sku?.productModel || '';
  const notices: string[] = [];
  if (isSpecMismatch(line.spec, skuModel)) {
    notices.push(`规格不符：商品 ${skuModel} ≠ 截图 ${line.spec}`);
  }
  const unitNotice = unitWarningText(line.unit, sku?.purchaseUnit);
  if (unitNotice) notices.push(unitNotice);
  return notices.join(' ');
}

/** 本次要生成的所有行里，有多少行商品规格与截图对不上 */
const specMismatchCount = computed(
  () =>
    imports.value.reduce(
      (sum, item) =>
        sum +
        item.lines.filter(
          (line) =>
            line.procurementSkuId &&
            !line.isPersonal &&
            isSpecMismatch(line.spec, skuModelFor(line)),
        ).length,
      0,
    ),
);

const matchedLineCount = computed(() =>
  imports.value.reduce(
    (sum, item) => sum + item.lines.filter((line) => line.state === 'MATCHED').length,
    0,
  ),
);
const matchedAmount = computed(() =>
  imports.value.reduce((sum, item) => sum + item.summary.matchedAmount, 0),
);
const allPersonal = computed(
  () =>
    imports.value.length > 0 &&
    imports.value.every(
      (item) =>
        item.lines.length > 0 && item.lines.every((line) => line.isPersonal),
    ),
);
const activeAllPersonal = computed(
  () =>
    !!activeImport.value &&
    activeImport.value.lines.length > 0 &&
    activeImport.value.lines.every((line) => line.isPersonal),
);
const paidText = computed(() => {
  const paid = activeImport.value?.paid;
  if (paid === null || paid === undefined) return '未读到';
  return `¥${money(paid)}`;
});

const reimbursementPreview = computed(() => {
  const paid = activeImport.value?.paid;
  if (paid === null || paid === undefined) return '—';
  const personal = Number(activeSummary.value?.personalAmount ?? 0);
  return `¥${Math.max(Number(paid) - personal, 0).toFixed(2)}`;
});

const blockReason = computed(() => {
  if (submitted.value) return '已保存，正在返回';
  // 先报当前这一单，再报别的单：否则站在盒马这页，按钮却写着「山姆：1 行待处理」
  const blocking = firstBlockedImport(
    activeImport.value,
    imports.value,
    (item) => importIssue(item) !== null,
  );
  if (blocking) {
    const who = blocking.channel || '这笔订单';
    const label = `${who}${blocking.orderTime ? ' ' + formatShortDate(blocking.orderTime) : ''}`;
    return `${label}：${importIssue(blocking)}`;
  }
  if (allPersonal.value) return '全是个人商品，不用记补货';
  if (matchedLineCount.value === 0) return '还没有可保存的明细';
  if (
    pageMode.value === 'replenishment' &&
    imports.value.some(
      (item) => item.paid === null || Number(item.paid ?? 0) <= 0,
    )
  ) {
    return '先填实付';
  }
  return '';
});

/**
 * 顶部那一行只报一件事：这道账合不合得上（商品 + 运费 + 包装 = 实付）。
 * 不再拿「模型抄的商品小计」比「商品行合计」——那是两个口径，必然打架。
 */
const amountStateText = computed(() =>
  feeSummary.value ? feeStatusText(feeSummary.value) : '',
);

/** 底部合计：一笔就直说，多笔要讲清是「几笔订单」的总数 */
const footerLabel = computed(() => {
  const count = imports.value.length;
  if (pageMode.value === 'replenishment') {
    if (count <= 1) return `将保存 ${matchedLineCount.value} 项`;
    return `${count} 笔 · 共 ${matchedLineCount.value} 项`;
  }
  if (count <= 1) return `将生成 ${matchedLineCount.value} 条采购记录`;
  return `${count} 笔订单 · 共 ${matchedLineCount.value} 条采购记录`;
});

/** 这单里单位和商品对不上的行（保存必被后端拦，先在页面上算进「待处理」） */
function unitMismatchLines(item: OrderImportView): OrderImportLineView[] {
  return item.lines.filter((line) => {
    if (line.isPersonal || !line.procurementSkuId) return false;
    const sku = skuOf(line);
    return Boolean(
      sku?.purchaseUnit && unitWarningText(line.unit, sku.purchaseUnit),
    );
  });
}

const activeUnitMismatchCount = computed(() =>
  activeImport.value ? unitMismatchLines(activeImport.value).length : 0,
);

const pendingLineCount = computed(
  () =>
    activeSummary.value.unmatched +
    activeSummary.value.needsSku +
    activeUnitMismatchCount.value,
);

function importIssue(item: OrderImportView): string | null {
  // 渠道没确认时，行级的「待处理」都是假象：确认渠道后会自动重匹配。
  if (!item.channel) return '先定渠道';
  const pending = item.summary.unmatched + item.summary.needsSku;
  if (pending > 0) return `${pending} 行要处理`;
  const unitMismatch = unitMismatchLines(item);
  if (unitMismatch.length > 0) {
    return `${unitMismatch.length} 行单位对不上，先改单位`;
  }
  const active = item.lines.filter((line) => !line.isPersonal);
  const badQty = active.filter((line) => !line.qty || line.qty <= 0);
  if (badQty.length > 0) return `${badQty.length} 行缺数量`;
  const badAmount = active.filter(
    (line) => line.lineTotal === null || line.lineTotal === undefined,
  );
  if (badAmount.length > 0) return `${badAmount.length} 行缺金额`;
  return null;
}
const canConfirm = computed(() => blockReason.value === '' && !submitted.value);

/* ---------------- 手填页（2026-11-18 收口） ---------------- */

/** 手填只记公司采购：个人采购不在这页出现，也不参与金额。 */
const manualLines = computed(() =>
  (activeImport.value?.lines || []).filter((line) => !line.isPersonal),
);

const manualGoodsTotal = computed(() =>
  round2(
    manualLines.value.reduce(
      (sum, line) => sum + (Number(line.lineTotal) || 0),
      0,
    ),
  ),
);

const manualPaid = computed(() => {
  const value = activeImport.value?.paid;
  if (value === null || value === undefined) return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
});

/**
 * 手填不再提供个人采购；可报销就是实付。
 * 历史草稿里若还留着个人行，仍然按「实付 − 个人」算，和保存后的记录口径一致。
 */
const manualReimbursement = computed(() => {
  if (manualPaid.value === null) return null;
  const personal = Number(activeSummary.value?.personalAmount || 0);
  return round2(Math.max(manualPaid.value - personal, 0));
});

const manualFeeText = computed(() => {
  const item = activeImport.value;
  if (!item) return '没填（选填）';
  const parts: string[] = [];
  if (item.shippingFee !== null && item.shippingFee !== undefined) {
    parts.push(`运费 ¥${money(item.shippingFee)}`);
  }
  if (item.packagingFee !== null && item.packagingFee !== undefined) {
    parts.push(`包装 ¥${money(item.packagingFee)}`);
  }
  return parts.length > 0 ? parts.join(' · ') : '没填（选填）';
});

/**
 * 实付和「商品合计 + 运费 + 包装费」的差额。
 * 手填允许抹零/优惠/临时加价，但不能静默；给一句提示让人确认。
 */
const manualFeeGap = computed(() => {
  if (manualPaid.value === null) return null;
  const item = activeImport.value;
  const shipping = Number(item?.shippingFee || 0);
  const packaging = Number(item?.packagingFee || 0);
  return round2(
    manualPaid.value - (manualGoodsTotal.value + shipping + packaging),
  );
});

const manualFeeGapText = computed(() => {
  const gap = manualFeeGap.value;
  if (gap === null || Math.abs(gap) <= 0.01) return '';
  return gap > 0
    ? `实付比「商品合计 + 运费/包装费」多 ¥${money(gap)}，可能是优惠或抹零；确认无误再保存。`
    : `实付比「商品合计 + 运费/包装费」少 ¥${money(Math.abs(gap))}，可能是优惠或抹零；确认无误再保存。`;
});

const manualSaveReason = computed(() => {
  const missing: string[] = [];
  if (!activeImport.value?.channel) missing.push('在哪买的');
  if (manualLines.value.length === 0) missing.push('第一项商品');
  if (manualPaid.value === null || manualPaid.value <= 0) missing.push('实付');
  return missing.length > 0 ? `还差：${missing.join('、')}` : '';
});

/** 手填的拦截原因只看手填自己的条件；兜底显示后端/页面已有的拦截原因。 */
const manualReasonText = computed(
  () => manualSaveReason.value || (canConfirm.value ? '' : blockReason.value),
);

const manualCanSave = computed(
  () =>
    manualSaveReason.value === '' &&
    canConfirm.value &&
    !submitting.value,
);

/** 空白手填页不装离开提醒：只在真的填了商品/金额时才拦。 */
const manualHasInput = computed(() => {
  const item = activeImport.value;
  if (!item) return false;
  return (
    (item.lines || []).length > 0 ||
    Number(item.paid || 0) > 0 ||
    Number(item.shippingFee || 0) > 0 ||
    Number(item.packagingFee || 0) > 0 ||
    // 抽屉里正在加/改的那一行也算：别让员工打了半行字，返回时没人提醒
    Boolean(editing.value && editDirty.value) ||
    // 费用弹层里已经输入、还没点保存的金额也算
    Boolean(
      feeEditing.value &&
        (feeEditing.value.paidText ||
          feeEditing.value.shippingText ||
          feeEditing.value.packagingText),
    )
  );
});

const manualToday = computed(() => {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(
    now.getDate(),
  ).padStart(2, '0')}`;
});

/** 下单日期按本地时区取，不能用 ISO 的 UTC 日期（凌晨会差一天）。 */
const manualOrderDate = computed(() => {
  const value = activeImport.value?.orderTime;
  if (!value) return manualToday.value;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return manualToday.value;
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(
    date.getDate(),
  ).padStart(2, '0')}`;
});

function formatManualDate(value: string) {
  const date = new Date(`${value}T00:00:00`);
  if (Number.isNaN(date.getTime())) return value;
  return `${date.getMonth() + 1}月${date.getDate()}日`;
}

const manualOrderDateLabel = computed(() => {
  const text = manualOrderDate.value;
  const label = formatManualDate(text);
  return text === manualToday.value ? `今天 · ${label}` : label;
});

function formatQuantity(value: unknown) {
  const number = Number(value);
  if (!Number.isFinite(number)) return '0';
  return String(Number(number.toFixed(3)));
}

function manualLineMeta(line: OrderImportLineView) {
  const model = String(skuModelFor(line) || '').trim();
  const packaging = packagingTextOf(line).trim();
  const parts = [model, packaging].filter(Boolean);
  if (parts.length === 2 && parts[1].includes(parts[0])) return parts[1];
  return parts.length > 0 ? parts.join(' · ') : '采购商品';
}

async function onManualDateChange(event: any) {
  const value = String(event?.detail?.value || '').trim();
  const item = activeImport.value;
  if (!item || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return;
  // 记录本身就是今天且已有 orderTime 时不用写；orderTime 为空时要补写，不能只靠显示默认今天
  if (value === manualOrderDate.value && item.orderTime) return;
  try {
    uni.showLoading({ title: '保存日期...', mask: true });
    // 后端的 parseOrderTime 对纯日期会得到 Invalid Date；补中午时间，按本地日期落库。
    const res: any = await updateOrderImport(item.id, {
      orderTime: `${value} 12:00`,
    });
    if (res?.code !== 0) throw new Error(res?.message || '日期没保存上');
    await load();
  } catch (error: any) {
    uni.showToast({ title: error?.message || '日期没保存上', icon: 'none' });
  } finally {
    uni.hideLoading();
  }
}

/** 手填第一项：渠道是选商品的前提，先把渠道问清楚，选完直接接着加。 */
function manualAddLine() {
  if (!activeImport.value) return;
  if (!activeImport.value.channel) {
    pendingAddAfterChannel.value = true;
    void changeChannel();
    return;
  }
  openNewLine();
}

// 抽屉里一改东西就把离开提醒装上：不然新行打了一半、点系统返回会静默丢掉
watch(editDirty, () => {
  if (manualMode.value) updateUnloadGuard();
});

// 费用弹层里输入了实付/运费/包装费、还没保存时，也要拦一下
watch(
  feeEditing,
  () => {
    if (manualMode.value) updateUnloadGuard();
  },
  { deep: true },
);

/**
 * 「离开前提醒」的开关（2026-11-14 老板真机反馈后收紧）。
 *
 * ⚠️ 这个提醒是装给**当时屏幕上那一页**的，不是装给「本页」的：
 * 本页被别的页压着时（点「新建商品」进了新增采购商品页）它还在跑 load()，
 * 跑完又装一次提醒 —— 于是提醒被装到了新增采购商品页上，
 * 那边保存完自动退回时被拦下，弹「这一笔还没保存」，
 * 可东西明明刚存好（老板在真机上碰到的就是这个）。
 * 所以只在这页真的显示着的时候才装；被盖住就先撤掉，回来再装。
 */
function updateUnloadGuard() {
  const api = (globalThis as any).wx;
  if (!api) return;
  const hasContent = manualMode.value
    ? manualHasInput.value
    : imports.value.length > 0;
  if (pageVisible && hasContent && !submitted.value) {
    api.enableAlertBeforeUnload?.({
      message: manualMode.value
        ? '这次手填还没保存，离开后填写的内容会丢掉。'
        : '这一笔还没保存，离开后要重新识别或手填。',
    });
  } else {
    api.disableAlertBeforeUnload?.();
  }
}

onLoad((options: Record<string, string>) => {
  const idsParam = String(options?.ids || '');
  const singleId = String(options?.id || '');
  listIds.value = idsParam
    ? idsParam
        .split(',')
        .map((value) => value.trim())
        .filter(Boolean)
    : singleId
      ? [singleId]
      : [];
  listId.value = listIds.value[0] || '';
  pageMode.value =
    options?.mode === 'replenishment' ? 'replenishment' : 'order-demand';
  manualMode.value = options?.manual === '1';
  // 手填只可能是补货：深链只带 manual=1 时也强制走补货保存，不能落到日采的确认接口
  if (manualMode.value) pageMode.value = 'replenishment';
  if (pageMode.value === 'replenishment') {
    uni.setNavigationBarTitle({
      title: manualMode.value ? '手填补货记录' : '核对补货记录',
    });
  }
  focusLastOnce = options?.focus === 'last';
  uni.$on('procurement-sku:created', handleSkuCreated);
  void load().finally(() => {
    loadedOnce = true;
  });
});

onShow(() => {
  pageVisible = true;
  // 回到这一页立刻把提醒装回来：别等 load() 回来，中间那几秒点返回就没人拦了
  updateUnloadGuard();
  if (loadedOnce) void load();
  if (pendingSkuToast) {
    const text = pendingSkuToast;
    pendingSkuToast = '';
    // 等导航落定再弹，否则会被新建商品页那条「已添加」顶掉
    setTimeout(() => uni.showToast({ title: text, icon: 'none' }), 240);
  }
});

onHide(() => {
  pageVisible = false;
  // 被别的页盖住（去了新建商品页）就先撤掉提醒：
  // 不然背后的 load() 会把提醒装到上面那一页去（2026-11-14）
  updateUnloadGuard();
});

onUnload(() => {
  if (searchTimer) {
    clearTimeout(searchTimer);
    searchTimer = null;
  }
  (globalThis as any).wx?.disableAlertBeforeUnload?.();
  uni.$off('procurement-sku:created', handleSkuCreated);
});

/** 原料目录：补货/手填选商品的前提；失败要能看见并重试，不能静默空着 */
async function loadCatalog() {
  if (catalogLoading.value) return;
  catalogLoading.value = true;
  catalogError.value = '';
  try {
    const res: any = await getStockPurchaseIngredients({});
    if (res?.code === 0 && Array.isArray(res.data)) {
      catalogIngredients.value = res.data;
    } else {
      throw new Error(res?.message || '原料没加载出来');
    }
  } catch (error: any) {
    catalogError.value = error?.message || '原料没加载出来';
  } finally {
    catalogLoading.value = false;
    if (pickerMode.value === 'sku') {
      // 抽屉是在目录回来之前打开的：自动落到第一个原料，别让右边一直空着
      if (!skuSearch.value.trim() && !pickerIngredientId.value) {
        const first = ingredientOptions.value[0];
        if (first) {
          pickerIngredientId.value = first.ingredientId;
          if (pageMode.value === 'replenishment') {
            void ensureSkusForIngredient(first.ingredientId);
          }
        }
      }
      // 目录回来时如果用户还在搜，重跑一次，别把「没找到」留在屏幕上
      if (skuSearch.value.trim()) {
        void runSkuSearch(skuSearch.value);
      }
    }
  }
}

async function load() {
  if (!listId.value) {
    // 没带清单 id（旧链接/手滑进来）：直接给空状态，别一直转圈
    loading.value = false;
    loaded.value = true;
    return;
  }
  if (imports.value.length === 0) loading.value = true;
  if (channelOptions.value.length === 0) void loadChannelOptions();
  if (
    pageMode.value === 'replenishment' &&
    catalogIngredients.value.length === 0 &&
    !catalogError.value
  ) {
    void loadCatalog();
  }
  if (pageMode.value === 'replenishment') {
    const results = await Promise.allSettled(
      listIds.value.map((id) => getOrderImports(id)),
    );
    let failed = false;
    const merged: any[] = [];
    for (const result of results) {
      if (result.status === 'fulfilled') {
        const res: any = result.value;
        if (res?.code === 0) {
          merged.push(...(res.data || []));
        } else {
          failed = true;
        }
      } else {
        failed = true;
      }
    }
    imports.value = merged.filter((item: any) => item.status === 'DRAFT');
    for (const item of imports.value) {
      for (const line of item.lines) {
        if (line.ingredientId) void ensureSkusForIngredient(line.ingredientId);
      }
    }
    if (activeIndex.value >= imports.value.length) activeIndex.value = 0;
    if (focusLastOnce && imports.value.length > 0) {
      activeIndex.value = imports.value.length - 1;
      focusLastOnce = false;
    }
    loaded.value = true;
    updateUnloadGuard();
    if (failed && imports.value.length === 0) {
      uni.showToast({ title: '加载失败，请重试', icon: 'none' });
    }
    loading.value = false;
    return;
  }
  const settled = await Promise.allSettled([
    getPurchaseListDetail(listId.value),
    getOrderImports(listId.value),
  ]);
  const detailRes = settled[0];
  const importRes = settled[1];
  let failed = false;
  if (detailRes.status === 'fulfilled') {
    const res: any = detailRes.value;
    if (res.code === 0) list.value = res.data;
    else failed = true;
  } else {
    failed = true;
  }
  if (importRes.status === 'fulfilled') {
    const res: any = importRes.value;
    if (res.code === 0) {
      imports.value = (res.data || []).filter((item: any) => item.status === 'DRAFT');
      if (activeIndex.value >= imports.value.length) activeIndex.value = 0;
      if (focusLastOnce && imports.value.length > 0) {
        activeIndex.value = imports.value.length - 1;
        focusLastOnce = false;
      }
      loaded.value = true;
      updateUnloadGuard();
    } else {
      failed = true;
    }
  } else {
    failed = true;
  }
  if (failed && imports.value.length === 0) {
    uni.showToast({ title: '加载失败，请重试', icon: 'none' });
  }
  loading.value = false;
}

/**
 * 新建商品回来：把这个商品补进原料的商品缓存。
 * 之前缓存里只有旧商品，刚建的那条不在列表里 —— 回到页面打开抽屉还是搜不到。
 */
function mergeSkuOverride(sku: any) {
  const ingredientId = String(sku?.ingredientId || '');
  if (!ingredientId || !sku?.id) return;
  const current = skuOverrides.value[ingredientId];
  if (!current) return; // 没拉过全量时，下一次 ensure 会把它一起带回来
  const mapped = {
    id: sku.id,
    name: sku.name,
    productModel: sku.productModel || null,
    packagingText: sku.packagingText || null,
    purchaseChannel: sku.purchaseChannel || null,
    purchaseUnit: sku.purchaseUnit || null,
    purchaseToBaseRatio:
      typeof sku.purchaseToBaseRatio === 'number'
        ? sku.purchaseToBaseRatio
        : null,
  };
  skuOverrides.value = {
    ...skuOverrides.value,
    [ingredientId]: [
      ...current.filter((item) => item.id !== mapped.id),
      mapped,
    ],
  };
}

function handleSkuCreated(payload: any) {
  // 只认本页发起的「新增商品」：别处新建商品时不必重拉本页
  if (!isSkuCreatedFor(payload, 'order-import')) return;
  const sku = payload?.sku;
  if (sku?.ingredientId) mergeSkuOverride(sku);

  // 手填的新行还没有行号：不能走「按行匹配」那条路，
  // 直接把刚建的商品选到当前这个还没保存的新行上。
  if (editing.value?.isNew && sku?.id) {
    selectSkuOnEditing(sku);
    notifySkuMatch('已选上刚新建的商品，补齐数量/单价再添加');
    return;
  }

  const lineId = String(payload?.lineId || newSkuFromLineId || '');
  if (sku?.id && sku?.ingredientId && lineId) {
    pendingSkuMatch.value = { lineId, sku };
    void load().then(() => void applyPendingSkuMatch());
    return;
  }
  void load();
}

/** 弹一句结果：页面还被新建商品页压着时先攒着，回来再弹 */
function notifySkuMatch(text: string) {
  if (pageVisible) {
    uni.showToast({ title: text, icon: 'none' });
    return;
  }
  pendingSkuToast = text;
}

/** 把刚建好的商品填进正在编辑的那一行（抽屉留着让人补数量/单价时用） */
function selectSkuOnEditing(sku: PendingSkuMatch['sku']) {
  if (!editing.value) return;
  const ingredient = ingredientOptions.value.find(
    (item) => item.ingredientId === sku.ingredientId,
  );
  chooseSku({
    ...sku,
    ingredientName: ingredient?.ingredientName || editing.value.ingredientName || '',
    baseUnit: ingredient?.baseUnit || editing.value.baseUnit || 'G',
  });
}

/**
 * 新建商品保存后自动匹配（2026-11-07 老板要求）：
 * 回到识别结果页时这一行直接变成「已匹配」刚建的商品，抽屉自动收起；
 * 只有数量/单价还没填好时才把抽屉留着，让人补完再保存。
 */
async function applyPendingSkuMatch() {
  const pending = pendingSkuMatch.value;
  if (!pending || applyingSkuMatch) return;

  const owner = imports.value.find((item) =>
    (item.lines || []).some((row) => row.id === pending.lineId),
  );
  if (!owner) {
    pendingSkuMatch.value = null;
    return;
  }

  // 商品是按渠道分身份的：员工在新建页把渠道改成了别家，就别硬挂到这笔上
  if (!canAutoMatchSku(pending.sku.purchaseChannel, owner.channel)) {
    const skuChannel = String(pending.sku.purchaseChannel || '').trim();
    const orderChannel = String(owner.channel || '').trim();
    pendingSkuMatch.value = null;
    notifySkuMatch(`新建的商品属于${skuChannel}，这笔是${orderChannel}，没有自动匹配`);
    return;
  }

  applyingSkuMatch = true;
  const drawerOpen = editing.value?.id === pending.lineId;
  try {
    const payload: Record<string, any> = {
      ingredientId: pending.sku.ingredientId,
      procurementSkuId: pending.sku.id,
      isPersonal: false,
    };

    if (drawerOpen) {
      const qty = parseNumber(editing.value.qtyText);
      const price = parseNumber(editing.value.priceText);
      if (qty === null || qty <= 0 || price === null || price < 0) {
        // 数量/单价还没填好：先把商品选上、抽屉留着，别把已经打好的字吞掉
        pendingSkuMatch.value = null;
        selectSkuOnEditing(pending.sku);
        notifySkuMatch('已选上刚新建的商品，补齐数量/单价再保存');
        return;
      }
      const name = String(editing.value.rawName || '').trim();
      if (name) payload.rawName = name;
      payload.qty = qty;
      payload.unitPrice = price;
      if (editing.value.unitText) payload.unit = editing.value.unitText;
    }

    if (manualMode.value) {
      // 手填换商品时名字和单位都跟新商品走，避免保存时把商品档案改名 / 单位对不上
      payload.rawName = pending.sku.name;
      if (pending.sku.purchaseUnit) payload.unit = pending.sku.purchaseUnit;
    }

    const res: any = await updateOrderImportLine(owner.id, pending.lineId, payload);
    if (res.code !== 0) throw new Error(res.message || '匹配失败');

    pendingSkuMatch.value = null;
    if (drawerOpen) closeEdit(true);
    await load();
    notifySkuMatch('已匹配刚新建的商品');
  } catch (error: any) {
    pendingSkuMatch.value = null;
    notifySkuMatch(error?.message || '匹配失败，请手动选商品');
    await load();
  } finally {
    applyingSkuMatch = false;
  }
}

// 核对到一半想补传一笔：不用退回详情页再点一次
async function pickMore() {
  if (importing.value) return;
  const paths = await chooseOrderShots();
  if (paths.length === 0) return;
  const before = imports.value.length;
  importing.value = true;
  uni.showLoading({ title: `上传 1/${paths.length}`, mask: true });
  let loadingShown = true;
  try {
    const result = await importOrderShots(listId.value, paths, (stage) => {
      uni.showLoading({ title: stage, mask: true });
    });
    uni.hideLoading();
    loadingShown = false;
    if (!result.ok) {
      if (result.kind === 'duplicate') {
        await load();
        uni.showToast({ title: '这张图已经传过了', icon: 'none' });
      } else {
        uni.showModal({ title: '没识别成功', content: result.message, showCancel: false });
      }
      return;
    }
    await load();
    activeIndex.value = Math.min(before, Math.max(imports.value.length - 1, 0));
  } catch (error: any) {
    uni.hideLoading();
    loadingShown = false;
    uni.showModal({
      title: '没识别成功',
      content: error?.message || '请稍后重试',
      showCancel: false,
    });
  } finally {
    if (loadingShown) uni.hideLoading();
    importing.value = false;
  }
}

function previewOriginal(item: OrderImportView, current = 0) {
  const urls = item.imageUrls ?? [];
  if (urls.length === 0) return;
  uni.previewImage({ urls, current: urls[current] });
}

function selectOrder(index: number) {
  activeIndex.value = index;
}

/**
 * 行状态。2026-11-05 起「已匹配」只留给认得准的：
 * 靠原料推出来、靠模型语义推出来的标「待确认」——不用逐行核对，
 * 但一眼能看出哪几行是猜的（生成时也只有这些行不会被改名）。
 */
function lineTrusted(line: OrderImportLineView) {
  return line.confidence === 'HIGH' || line.matchSource === 'MANUAL';
}

function stateText(line: OrderImportLineView) {
  if (line.state === 'MATCHED') return lineTrusted(line) ? '已匹配' : '待确认';
  if (line.state === 'PERSONAL') return '个人';
  // 渠道没确认：商品还没开始匹配，别让员工以为要一行行手选
  if (activeImport.value && !activeImport.value.channel) return '等渠道';
  if (line.state === 'NEEDS_SKU') return '选商品';
  return '选原料';
}

function stateClass(line: OrderImportLineView) {
  if (line.state === 'MATCHED' && !lineTrusted(line)) return 'matched-review';
  return line.state.toLowerCase().replace('_', '-');
}

function tabState(item: OrderImportView) {
  const issue = importIssue(item);
  if (issue) return issue;
  return pageMode.value === 'replenishment'
    ? `可保存 ${item.summary.matched} 项`
    : `可生成 ${item.summary.matched} 条`;
}

/**
 * 按需拉某原料的全部采购商品。
 * 目录接口每个原料只带一个推荐商品；补货改行/加行时必须能看到同一原料的其它规格，
 * 否则 AI 挂了一个非推荐商品时页面会显示"还没有匹配"，还可能挂错包装倍数。
 */
async function ensureSkusForIngredient(ingredientId?: string | null) {
  if (!ingredientId) return;
  if (skuOverrides.value[ingredientId] || loadingSkuIngredients.has(ingredientId)) {
    return;
  }
  loadingSkuIngredients.add(ingredientId);
  loadingSkuIds.value = [...loadingSkuIds.value, ingredientId];
  try {
    const res: any = await getIngredientProcurementSkus(ingredientId);
    if (res?.code === 0 && Array.isArray(res.data)) {
      const skus = res.data
        .filter((sku: any) => sku.isActive !== false)
        .map((sku: any) => ({
          id: sku.id,
          name: sku.name,
          productModel: sku.productModel || null,
          packagingText: sku.packagingText || null,
          purchaseChannel: sku.purchaseChannel || null,
          purchaseUnit: sku.purchaseUnit || null,
          purchaseToBaseRatio:
            typeof sku.purchaseToBaseRatio === 'number'
              ? sku.purchaseToBaseRatio
              : null,
        }));
      // 和已有缓存合并：新建商品回来时可能已经补过一条，别让慢请求把它覆盖掉
      const previous = skuOverrides.value[ingredientId] || [];
      const merged = new Map(previous.map((item) => [item.id, item]));
      for (const row of skus) merged.set(row.id, row);
      skuOverrides.value = {
        ...skuOverrides.value,
        [ingredientId]: [...merged.values()],
      };
    }
  } catch {
    // 拉不到就继续用推荐商品，不阻断改行
  } finally {
    loadingSkuIngredients.delete(ingredientId);
    loadingSkuIds.value = loadingSkuIds.value.filter((id) => id !== ingredientId);
  }
}

function selectPickerIngredient(ingredientId: string) {
  pickerIngredientId.value = ingredientId;
  if (pageMode.value === 'replenishment') {
    void ensureSkusForIngredient(ingredientId);
  }
}

async function openEdit(line: OrderImportLineView) {
  // 日采的 SKU 已经在清单里；只有补货/手填的目录需要按原料补全
  if (line.ingredientId && pageMode.value === 'replenishment') {
    await ensureSkusForIngredient(line.ingredientId);
  }
  const ingredient = ingredientOptions.value.find(
    (item) => item.ingredientId === line.ingredientId,
  );
  const sku = ingredient?.skus.find((item) => item.id === line.procurementSkuId);
  sheetOpenedAt = Date.now();
  editing.value = {
    ...line,
    rawNameOrig: line.rawName,
    qtyText: line.qty === null ? '' : String(line.qty),
    unitText: line.unit || '',
    priceText: line.unitPrice === null ? '' : money(line.unitPrice),
    ingredientName: ingredient?.ingredientName || '',
    skuName: sku?.name || (manualMode.value ? line.rawName : '') || '',
    skuModel: sku?.productModel || '',
    skuPackagingText: sku?.packagingText || '',
    skuRatio: sku?.purchaseToBaseRatio ?? null,
    // 商品自己的采购单位（2026-11-11）：单位清单和"是否不符"都以它为准
    skuPurchaseUnit: sku?.purchaseUnit || '',
    baseUnit: ingredient?.baseUnit || 'G',
    _origSkuId: line.procurementSkuId || '',
    unitOrig: line.unit || '',
    isPersonalOrig: Boolean(line.isPersonal),
    // 截图上的小计：不再让人手改，只拿来对账（2026-11-05）
    // 手填没有截图：别把行小计当成「截图小计」，否则弹窗会写「与截图小计一致」
    _origTotal: manualMode.value
      ? null
      : line.aiLineTotal ?? line.lineTotal ?? null,
    _origQtyText: line.qty === null ? '' : String(line.qty),
    // 跟输入框里的格式保持一致（价格按两位小数显示），否则一打开就算「已改动」
    _origPriceText: line.unitPrice === null ? '' : money(line.unitPrice),
  };
}

/** 手填：新开一行，复用同一个行编辑弹窗。 */
function openNewLine() {
  if (!activeImport.value) return;
  openEdit({
    id: '',
    rawName: '',
    spec: null,
    qty: 1,
    unit: null,
    unitPrice: null,
    lineTotal: null,
    aiLineTotal: null,
    ingredientId: null,
    procurementSkuId: null,
    isPersonal: false,
    editedByUser: false,
    confidence: 'HIGH',
    matchSource: 'MANUAL',
    state: 'UNMATCHED',
    purchaseItemId: null,
  } as any);
  editing.value.isNew = true;
  editing.value._origTotal = null;
  editing.value.rawNameOrig = '';
  editing.value._origQtyText = '1';
  editing.value._origPriceText = '';
}

/**
 * 关掉弹窗。改过东西又没保存时先问一句（2026-11-05）：
 * 点蒙层就关、改了半天白改，是这类弹窗最容易挨骂的地方。
 */
async function closeEdit(force = false) {
  // 刚打开、或刚关掉选择器的那一下，别把抽屉一起关掉（WeChat 里会穿透）
  if (!force && Date.now() - Math.max(sheetOpenedAt, pickerClosedAt) < 350) return;
  if (!force && editDirty.value) {
    const confirmed = await new Promise<boolean>((resolve) => {
      uni.showModal({
        title: '还没保存',
        content: '这一行的改动还没保存，确定关掉吗？',
        confirmText: '关掉',
        success: (res) => resolve(Boolean(res.confirm)),
        fail: () => resolve(false),
      });
    });
    if (!confirmed) return;
  }
  editing.value = null;
  pickerMode.value = 'none';
}

function openFeeEdit() {
  const item = activeImport.value;
  if (!item) return;
  feeEditing.value = {
    paidText:
      item.paid === null || item.paid === undefined ? '' : String(item.paid),
    shippingText: item.shippingFee === null ? '' : String(item.shippingFee),
    packagingText: item.packagingFee === null ? '' : String(item.packagingFee),
  };
}

function closeFeeEdit() {
  feeEditing.value = null;
}

/**
 * 保存运费/包装费。允许员工随便改（模型读错是常态），
 * 但保留模型原值并标「已改动」，审核时能对照。
 */
function openOrderInfo() {
  const item = activeImport.value;
  if (!item) return;
  orderInfoEditing.value = {
    orderNoText: item.orderNo || '',
    expectedText: item.expectedDeliveryAt
      ? String(item.expectedDeliveryAt).slice(0, 10)
      : '',
  };
}

async function saveOrderInfo() {
  const item = activeImport.value;
  const form = orderInfoEditing.value;
  if (!item || !form || orderInfoSaving.value) return;
  const expected = form.expectedText.trim();
  if (expected && !/^\d{4}-\d{2}-\d{2}$/.test(expected)) {
    uni.showToast({ title: '预计到货请填 YYYY-MM-DD', icon: 'none' });
    return;
  }
  orderInfoSaving.value = true;
  try {
    const res: any = await updateOrderImport(item.id, {
      orderNo: form.orderNoText.trim() || null,
      expectedDeliveryAt: expected || null,
    });
    if (res.code !== 0) throw new Error(res.message || '保存失败');
    orderInfoEditing.value = null;
    await load();
    uni.showToast({ title: '已保存', icon: 'none' });
  } catch (error: any) {
    uni.showToast({ title: error?.message || '保存失败', icon: 'none' });
  } finally {
    orderInfoSaving.value = false;
  }
}

async function saveFeeEdit() {
  const form = feeEditing.value;
  const item = activeImport.value;
  if (feeSaving.value || !form || !item) return;

  const shippingResult = parseFeeInput(form.shippingText, '运费');
  if (shippingResult.error) {
    uni.showToast({ title: shippingResult.error, icon: 'none' });
    return;
  }
  const packagingResult = parseFeeInput(form.packagingText, '包装费');
  if (packagingResult.error) {
    uni.showToast({ title: packagingResult.error, icon: 'none' });
    return;
  }
  const paid = parseNumber(form.paidText);
  // 日采的实付允许继续留空（原来就不强制）；补货必须有实付才能算报销。
  if (pageMode.value === 'replenishment' && (paid === null || paid <= 0)) {
    uni.showToast({ title: '请填订单实付金额', icon: 'none' });
    return;
  }

  feeSaving.value = true;
  try {
    const payload: any = {
      shippingFee: shippingResult.value,
      packagingFee: packagingResult.value,
    };
    if (paid !== null && paid > 0) {
      payload.paid = paid;
    }
    const res: any = await updateOrderImport(item.id, payload);
    if (res.code !== 0) throw new Error(res.message || '保存失败');
    closeFeeEdit();
    await load();
    uni.showToast({ title: '已保存', icon: 'success' });
  } catch (error: any) {
    uni.showToast({ title: error?.message || '保存失败', icon: 'none' });
  } finally {
    feeSaving.value = false;
  }
}

function openSkuPicker() {
  if (editing.value?.isPersonal) return;
  // 商品是按渠道列的：这笔还没定渠道时先别让人挑商品（页面顶部有渠道门禁）
  if (!pickerOrderChannel.value) {
    uni.showToast({
      title: manualMode.value ? '先选在哪买的' : '先选这笔订单的渠道',
      icon: 'none',
    });
    return;
  }
  skuSearch.value = '';
  // 打开就停在「这行现在匹配的原料」上：绝大多数时候右边一眼就能找到
  pickerIngredientId.value =
    editing.value?.ingredientId || ingredientOptions.value[0]?.ingredientId || '';
  // 日采（order-demand）的候选已经全在清单里，不必也不该再拉一遍商品
  if (pageMode.value === 'replenishment') {
    void ensureSkusForIngredient(pickerIngredientId.value);
  }
  pickerMode.value = 'sku';
}

function closePicker() {
  pickerMode.value = 'none';
  pickerClosedAt = Date.now();
}

function chooseSku(sku: any) {
  editing.value.procurementSkuId = sku.id;
  editing.value.skuName = sku.name;
  editing.value.skuModel = sku.productModel || '';
  editing.value.skuPackagingText = sku.packagingText || '';
  editing.value.skuRatio =
    typeof sku.purchaseToBaseRatio === 'number' ? sku.purchaseToBaseRatio : null;
  editing.value.skuPurchaseUnit = sku.purchaseUnit || '';
  // 单位必须和商品一致（散称商品也一样）。但**不静默改**已有单位：
  // 「3 斤」挂到「按克卖」的商品上改成「3 克」会差 500 倍，
  // 只补空值，对不上的交给页面提示 + 生成时的单位门禁。
  if (manualMode.value) {
    // 手填的名字/单位都跟着商品走：页面不让改名字，避免保存时把商品档案改名；
    // 换商品时单位也跟着换，否则「斤」挂到按 kg 卖的商品上会差倍数。
    editing.value.rawName = sku.name;
    editing.value.unitText = sku.purchaseUnit || editing.value.unitText || '';
  } else {
    const currentUnit = String(editing.value.unitText || '').trim();
    if (sku.purchaseUnit && !currentUnit) {
      editing.value.unitText = sku.purchaseUnit;
    }
  }
  editing.value.ingredientId = sku.ingredientId;
  editing.value.ingredientName = sku.ingredientName;
  editing.value.baseUnit = sku.baseUnit || 'G';
  editing.value.isPersonal = false;
  // 员工自己挑的 = 认得出来，生成时才会同步商品名
  editing.value.matchSource = 'MANUAL';
  pickerMode.value = 'none';
}

/**
 * 个人采购只切换标记，不动已经选好的商品（2026-11-05）。
 * 以前一打开开关就把原料和商品清空、关掉也回不来，等于点错一下就白选。
 */
function onPersonalChange(event: any) {
  editing.value.isPersonal = Boolean(event?.detail?.value);
}

/** 数量一次 +/-1，省得为改个数字弹一次键盘 */
function stepQty(delta: number) {
  const current = parseNumber(editing.value?.qtyText);
  const next = Math.max(1, Math.round((current ?? 1) + delta));
  editing.value.qtyText = String(next);
}

/** 单位只给常用件数单位：写「斤」这类，生成时会被拦下来白填一遍 */
/**
 * 按截图小计反算单价（2026-11-05）。
 * 有特价/优惠时，数量 × 单价 天然对不上截图：一键把单价改成「截图小计 ÷ 数量」，
 * 这样小计、截图、整单核对三者才是一致的。
 */
function alignToReceipt() {
  const receipt = receiptTotal.value;
  const qty = parseNumber(editing.value?.qtyText);
  if (receipt === null || qty === null || qty <= 0) return;
  editing.value.priceText = money(round2(receipt / qty));
}

/**
 * 单位只给常用件数单位：写「斤」这类，生成时会被拦下来白填一遍。
 * 用弹层而不是 showActionSheet —— 那个最多 6 项，多了直接报错不弹（2026-11-05）。
 */
function openUnitPicker() {
  if (editing.value?.isPersonal) return;
  // 手填的单位必须跟着采购商品：不让人在这里另选一个单位，避免「斤」挂到按 kg 卖的商品上
  if (manualMode.value) {
    uni.showToast({ title: '单位跟着采购商品走', icon: 'none' });
    return;
  }
  // 单位只有一处来源（商品的采购单位）：还没选商品时没有可选项
  if (unitOptions.value.length === 0) {
    uni.showToast({ title: '先选商品，单位跟着商品走', icon: 'none' });
    return;
  }
  unitPicking.value = true;
}

function chooseUnit(unit: string) {
  if (editing.value) editing.value.unitText = unit;
  unitPicking.value = false;
}

/** 搜索结果里某个原料「本渠道没有商品」时，直接拿这个原料去新建。 */
function goNewSkuForIngredient(ingredientId: string) {
  pickerIngredientId.value = ingredientId;
  goNewSku();
}

function goNewSku() {
  const ingredient = ingredientOptions.value.find(
    (item) =>
      item.ingredientId === (pickerIngredientId.value || editing.value?.ingredientId),
  );
  if (!ingredient) {
    uni.showToast({ title: '先在清单里选一个商品', icon: 'none' });
    return;
  }
  pickerMode.value = 'none';
  // 记住是从哪一行点出去的：新建页保存后要把商品直接匹配回这一行
  const fromLineId = String(editing.value?.id || '');
  newSkuFromLineId = fromLineId;
  uni.navigateTo({
    url:
      `/pages/staff-purchasing/procurement-sku-create?` +
      `ingredientId=${encodeURIComponent(ingredient.ingredientId)}` +
      `&ingredientName=${encodeURIComponent(ingredient.ingredientName)}` +
      `&baseUnit=${encodeURIComponent(ingredient.baseUnit)}` +
      // 新建的商品就属于这笔的渠道，带过去并锁死（2026-11-07）
      `&channel=${encodeURIComponent(pickerOrderChannel.value)}` +
      // 带上识别记录：服务端据此校验「渠道必须是这笔订单的渠道」
      `&importId=${encodeURIComponent(activeImport.value?.id || '')}` +
      (fromLineId ? `&lineId=${encodeURIComponent(fromLineId)}` : '') +
      // 广播只回本页：详情页也听着这条广播，不能让它跟着开抽屉
      `&${buildSkuCreateQuery('order-import')}`,
  });
}

async function deleteEditingLine() {
  const item = activeImport.value;
  const line = editing.value;
  if (!item || !line || line.isNew) return;
  const confirmed = await new Promise<boolean>((resolve) => {
    uni.showModal({
      title: '删掉这一行？',
      content: '删掉后这行不计账，也不会进报销。',
      confirmColor: '#b4453a',
      success: (res) => resolve(Boolean(res.confirm)),
      fail: () => resolve(false),
    });
  });
  if (!confirmed) return;
  try {
    const res: any = await deleteOrderImportLine(item.id, line.id);
    if (res.code !== 0) throw new Error(res.message || '删除失败');
    closeEdit(true);
    await load();
    uni.showToast({ title: '已删除', icon: 'none' });
  } catch (error: any) {
    uni.showToast({ title: error?.message || '删除失败', icon: 'none' });
  }
}

async function saveEdit() {
  if (saving.value || !editing.value || !activeImport.value) return;

  const qty = parseNumber(editing.value.qtyText);
  if (qty === null || qty <= 0) {
    uni.showToast({ title: '请先填数量', icon: 'none' });
    return;
  }
  const price = parseNumber(editing.value.priceText);
  if (price === null || price < 0) {
    uni.showToast({ title: '请先填单价', icon: 'none' });
    return;
  }

  // 手填必须挂采购商品：名字、单位、克数都跟着商品走，没商品就没法记账。
  // 后端也会拦（请先选择原料），这里先拦一次，别让人填完才看到失败。
  if (manualMode.value && !editing.value.procurementSkuId) {
    uni.showToast({ title: '先选采购商品', icon: 'none' });
    return;
  }

  // 规格对不上不硬拦，但必须让员工确认一次：
  // 生成后克数是按商品规格算的，差 300g/500g 会直接抬高折合单价。
  if (!manualMode.value && editingSpecWarning.value) {
    const confirmed = await new Promise<boolean>((resolve) => {
      uni.showModal({
        title: '规格和截图不一致',
        content: `${editingSpecWarning.value}仍要这样保存吗？`,
        confirmText: '仍然保存',
        confirmColor: '#b4453a',
        success: (res) => resolve(Boolean(res.confirm)),
        fail: () => resolve(false),
      });
    });
    if (!confirmed) return;
  }

  const isNew = Boolean(editing.value.isNew);
  const nameChanged =
    !manualMode.value &&
    String(editing.value.rawName || '').trim() !==
      String(editing.value.rawNameOrig || '').trim();
  saving.value = true;
  try {
    const payload = {
      // 手填的名字就是采购商品名：不允许页面上改，避免保存时把商品档案改名。
      rawName: manualMode.value
        ? String(editing.value.skuName || editing.value.rawName || '').trim()
        : String(editing.value.rawName || '').trim(),
      qty,
      unit: editing.value.unitText || null,
      unitPrice: price,
      lineTotal: editingTotal.value,
      ingredientId: editing.value.isPersonal ? null : editing.value.ingredientId || null,
      procurementSkuId: editing.value.isPersonal
        ? null
        : editing.value.procurementSkuId || null,
      isPersonal: manualMode.value ? false : editing.value.isPersonal,
    };
    const res: any = isNew
      ? await createOrderImportLine(activeImport.value.id, payload)
      : await updateOrderImportLine(
          activeImport.value.id,
          editing.value.id,
          payload,
        );
    if (res.code !== 0) throw new Error(res.message || '保存失败');
    closeEdit(true);
    await load();
    uni.showToast({
      title: isNew
        ? '已添加'
        : nameChanged
          ? '已保存，名字已改'
          : '已保存',
      icon: 'none',
    });
  } catch (error: any) {
    uni.showToast({ title: error?.message || '保存失败', icon: 'none' });
  } finally {
    saving.value = false;
  }
}

async function changeChannel() {
  if (!activeImport.value) return;
  // 手填已经加了商品：渠道换了，商品还是旧渠道的，保存后渠道和商品会对不上。
  // 手填的量很小，先让人删掉再换，比事后改数据安全。
  if (manualMode.value && (activeImport.value.lines || []).length > 0) {
    uni.showModal({
      title: '渠道不能直接改',
      content: '这笔已经加了商品。要换渠道，请先删掉这些项，或者放弃这次重新记。',
      showCancel: false,
    });
    return;
  }
  if (channelOptions.value.length === 0) await loadChannelOptions();
  channelPicking.value = true;
}

function closeChannelPicker() {
  channelPicking.value = false;
  pendingAddAfterChannel.value = false;
}

/**
 * 选完渠道立刻保存：后端会按新渠道重新匹配还没人工动过的行
 * （2026-11-05；以前只改个名字，行不会重算，改完等于没改）。
 */
async function chooseChannel(channel: string) {
  const current = activeImport.value;
  if (!current) return;
  channelPicking.value = false;
  if (current.channel === channel) {
    // 手填：加第一项时点开渠道又选了当前渠道，选完也要继续加商品
    if (manualMode.value && pendingAddAfterChannel.value) {
      pendingAddAfterChannel.value = false;
      openNewLine();
    }
    return;
  }
  try {
    const res: any = await updateOrderImport(current.id, { channel });
    if (res.code !== 0) throw new Error(res.message || '保存失败');
    await load();
    if (manualMode.value && pendingAddAfterChannel.value) {
      pendingAddAfterChannel.value = false;
      openNewLine();
    }
  } catch (error: any) {
    pendingAddAfterChannel.value = false;
    uni.showToast({ title: error?.message || '保存失败', icon: 'none' });
  }
}

/** 渠道清单只拉一次；后台加了渠道，重进页面即可看到 */
async function loadChannelOptions() {
  try {
    const res: any = await getPurchaseChannelOptions();
    if (res.code === 0 && Array.isArray(res.data) && res.data.length > 0) {
      channelOptions.value = res.data.map((item: any) => item.code);
      const map: Record<string, string> = {};
      for (const item of res.data) {
        if (item?.code) map[item.code] = item.label || item.code;
      }
      channelLabelMap.value = map;
      return;
    }
    const fallback: any = await getPurchaseChannels();
    if (fallback.code === 0 && Array.isArray(fallback.data)) {
      channelOptions.value = fallback.data;
    }
  } catch (error) {
    console.error('加载渠道清单失败', error);
  }
}

async function discardActive() {
  if (!activeImport.value) return;
  const confirmed = await new Promise<boolean>((resolve) => {
    uni.showModal({
      title: manualMode.value ? '放弃这次填写？' : '放弃这一笔？',
      content: manualMode.value
        ? '放弃后这一笔填的内容会删除，不能恢复。'
        : '放弃后这一笔填的内容会删除，不能恢复；截图还在相册里，可以重新传。',
      confirmText: '放弃',
      success: (res) => resolve(Boolean(res.confirm)),
    });
  });
  if (!confirmed) return;
  try {
    await discardOrderImport(activeImport.value.id);
    await load();
    if (imports.value.length === 0) goBack();
  } catch (error: any) {
    uni.showToast({ title: error?.message || '操作失败', icon: 'none' });
  }
}

async function confirmDuplicateOrderIfAny(): Promise<boolean> {
  if (pageMode.value !== 'replenishment') return true;
  for (const item of imports.value) {
    if (item.status !== 'DRAFT' || !item.orderNo) continue;
    try {
      const res: any = await findDuplicateReplenishmentOrder({
        orderNo: item.orderNo,
        channel: item.channel || null,
      });
      if (res?.code !== 0 || !res.data) continue;
      const confirmed = await new Promise<boolean>((resolve) => {
        uni.showModal({
          title: '这笔订单好像记过了',
          content: `订单号 #${item.orderNo} 已经有一笔补货记录（${res.data.channel || '渠道未填'}）。如果这是同一笔订单，请不要重复记；确定还要再记一笔吗？`,
          confirmText: '仍然保存',
          confirmColor: '#b4453a',
          success: (modal) => resolve(Boolean(modal.confirm)),
          fail: () => resolve(false),
        });
      });
      if (!confirmed) return false;
    } catch {
      // 查重失败不阻断正常保存
    }
  }
  return true;
}

async function submit() {
  if (!canConfirm.value || submitting.value) return;
  const ids = imports.value.filter((item) => item.status === 'DRAFT').map((item) => item.id);
  if (ids.length === 0) return;

  // 生成前最后确认一次：有行的商品规格和截图对不上，
  // 生成后克数/单价会按商品规格算，不能让员工在不知情的情况下过。
  if (specMismatchCount.value > 0) {
    const confirmed = await new Promise<boolean>((resolve) => {
      uni.showModal({
        title: '有商品规格和截图不一致',
        content: `共 ${specMismatchCount.value} 行：保存后克数和单价会按采购商品的规格算，可能和这单实际付的钱对不上。建议先回详情页新建对应规格的商品。仍要保存吗？`,
        confirmText: '仍然生成',
        confirmColor: '#b4453a',
        success: (res) => resolve(Boolean(res.confirm)),
        fail: () => resolve(false),
      });
    });
    if (!confirmed) return;
  }

  const duplicateConfirmed = await confirmDuplicateOrderIfAny();
  if (!duplicateConfirmed) return;

  submitting.value = true;
  try {
    if (pageMode.value === 'replenishment') {
      const listIdsToSave = Array.from(
        new Set(
          imports.value
            .filter((item) => item.status === 'DRAFT')
            .map((item) => String(item.purchaseListId || ''))
            .filter(Boolean),
        ),
      );
      let savedCount = 0;
      let skippedCount = 0;
      const failures: string[] = [];
      for (const id of listIdsToSave) {
        try {
          const saved: any = await saveReplenishmentRecord(id, {});
          if (saved.code !== 0) throw new Error(saved.message || '保存失败');
          savedCount += 1;
        } catch (error: any) {
          const message = String(error?.message || '保存失败');
          // 整单都是个人商品：不生成记录是正常的，别让一笔个人单拖垮整批。
          if (message.includes('整单都是个人商品')) {
            skippedCount += 1;
            continue;
          }
          failures.push(message);
        }
      }
      if (failures.length > 0) {
        throw new Error(
          `已保存 ${savedCount} 笔，${failures.length} 笔没成功：${failures[0]}`,
        );
      }
      submitted.value = true;
      const suffix = skippedCount > 0 ? `，跳过 ${skippedCount} 笔个人单` : '';
      uni.showToast({
        title: `已保存 ${savedCount} 笔补货记录${suffix}`,
        icon: 'success',
      });
      (globalThis as any).wx?.disableAlertBeforeUnload?.();
      setTimeout(() => uni.navigateBack(), 800);
      return;
    }

    const res: any = await confirmOrderImports(ids);
    if (res.code !== 0) throw new Error(res.message || '保存失败');
    submitted.value = true;
    const renamed = Array.isArray(res.data?.renamed) ? res.data.renamed.length : 0;
    uni.showToast({
      title: renamed
        ? `已生成 ${res.data?.createdCount ?? ''} 条记录，更新 ${renamed} 个商品名`
        : `已生成 ${res.data?.createdCount ?? ''} 条记录`,
      icon: 'success',
    });
    // 存好了就别再拦自己：提醒只是给"还没存"准备的（2026-11-14）
    (globalThis as any).wx?.disableAlertBeforeUnload?.();
    setTimeout(() => uni.navigateBack(), 700);
  } catch (error: any) {
    // 失败才解锁；成功时保持锁定，避免返回动画期间重复提交。
    submitting.value = false;
    // 多笔补货时前几笔可能已经存好：重拉一次，别让重试去重复保存。
    if (pageMode.value === 'replenishment') {
      await load();
    }
    uni.showModal({
      title: '保存失败',
      content: error?.message || '请检查后重试',
      showCancel: false,
    });
  }
}

function goBack() {
  uni.navigateBack();
}

function parseNumber(value: string): number | null {
  const trimmed = String(value ?? '').trim();
  if (!trimmed) return null;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? parsed : null;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/** 两个金额是否等价；null 只等于 null */
function sameAmount(
  left: number | null | undefined,
  right: number | null | undefined,
): boolean {
  const a = left === null || left === undefined ? null : Number(left);
  const b = right === null || right === undefined ? null : Number(right);
  if (a === null || b === null) return a === b;
  return Math.abs(a - b) <= 0.005;
}

/** 费用输入：空 = 没读到（null），最多两位小数 */
function parseFeeInput(
  text: string,
  label: string,
): { value: number | null; error: string | null } {
  const trimmed = String(text ?? '').trim();
  if (!trimmed) return { value: null, error: null };
  if (!/^\d+(\.\d{1,2})?$/.test(trimmed)) {
    return { value: null, error: `${label}最多两位小数，例如 2.00` };
  }
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed)) {
    return { value: null, error: `${label}请填数字` };
  }
  if (parsed > 5000) {
    return { value: null, error: `${label}超过 5000 元，请核对` };
  }
  return { value: round2(parsed), error: null };
}

function money(value: number | null | undefined) {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) {
    return '0.00';
  }
  return Number(value).toFixed(2);
}

function formatShortDate(value: string | null) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return `${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

/**
 * 订单信息那一行：已签收的订单优先显示签收时间。
 *
 * 已完成的订单没有「预计到货」，只有签收/成交时间；以前只读预计到货，
 * 页面就会显示「预计到货 未填」，看起来像识别失败。
 */
function orderInfoText(item: OrderImportView) {
  const orderNo = item.orderNo || '未填';
  if (item.deliveredAt) {
    return `订单号 ${orderNo} · 已签收 ${formatShortDate(item.deliveredAt)}，保存后直接算到货`;
  }
  const expected = item.expectedDeliveryAt
    ? formatShortDate(item.expectedDeliveryAt)
    : '未填';
  return `订单号 ${orderNo} · 预计到货 ${expected}`;
}

function emptySummary() {
  return {
    total: 0,
    matched: 0,
    personal: 0,
    unmatched: 0,
    needsSku: 0,
    matchedAmount: 0,
    personalAmount: 0,
  };
}
</script>

<style scoped lang="scss">
.review-page {
  min-height: 100vh;
  background: #f3eddd;
  padding: 20rpx 24rpx 300rpx;
  box-sizing: border-box;
}

/* ---------- 手填页（2026-11-18 收口） ---------- */
.review-page.manual-review {
  background: #fbfcf7;
  padding-bottom: 280rpx;
}

.manual-page {
  display: flex;
  flex-direction: column;
  gap: 16rpx;
}

.manual-card {
  background: #ffffff;
  border: 1rpx solid #e7e3d6;
  border-radius: 20rpx;
  padding: 20rpx 24rpx;
}

.manual-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16rpx;
  padding: 16rpx 0;
  border-bottom: 1rpx dashed #f1eee2;
  min-height: 88rpx;
}

.manual-row:last-child {
  border-bottom: none;
}

.manual-label {
  font-size: 26rpx;
  color: #6b6653;
  flex: none;
}

.manual-value {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8rpx;
  min-width: 0;
  font-size: 28rpx;
  font-weight: 600;
  color: #1e3a2f;
  text-align: right;
}

.manual-missing {
  color: #b4453a;
  font-weight: 700;
}

.manual-chev {
  color: #b9b2a0;
  font-size: 28rpx;
  line-height: 1;
}

.manual-tag {
  background: #e8f0e9;
  color: #1e3a2f;
  border-radius: 6rpx;
  padding: 4rpx 12rpx;
  font-size: 24rpx;
  font-weight: 700;
}

.manual-card-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 16rpx;
  margin-bottom: 6rpx;
}

.manual-card-title {
  font-size: 30rpx;
  font-weight: 800;
  color: #1e3a2f;
}

.manual-card-count {
  font-size: 24rpx;
  color: #6b6653;
}

.manual-card-edit {
  font-size: 24rpx;
  color: #2f6b4f;
  font-weight: 600;
  padding: 10rpx 0 10rpx 20rpx;
}

.manual-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8rpx;
  padding: 30rpx 0 18rpx;
  text-align: center;
}

.manual-empty-title {
  font-size: 28rpx;
  font-weight: 700;
  color: #3c3a32;
}

.manual-empty-hint {
  font-size: 24rpx;
  color: #6b6653;
}

.manual-item {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16rpx;
  padding: 18rpx 0;
  border-bottom: 1rpx solid #f4f1e7;
}

.manual-item:last-of-type {
  border-bottom: none;
}

.manual-item-main {
  display: flex;
  flex-direction: column;
  gap: 6rpx;
  min-width: 0;
}

.manual-item-name {
  font-size: 28rpx;
  font-weight: 700;
  color: #1e3a2f;
  word-break: break-all;
}

.manual-item-meta {
  font-size: 24rpx;
  color: #6b6653;
  line-height: 1.45;
  word-break: break-all;
}

.manual-item-right {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 6rpx;
  flex: none;
}

.manual-item-amount {
  font-size: 28rpx;
  font-weight: 800;
  color: #1e3a2f;
}

.manual-item-calc {
  font-size: 24rpx;
  color: #6b6653;
  white-space: nowrap;
}

.manual-add {
  margin-top: 14rpx;
  height: 88rpx;
  display: flex;
  align-items: center;
  justify-content: center;
  border: 1rpx dashed #c9c1ad;
  border-radius: 14rpx;
  background: #fbf9f0;
  font-size: 26rpx;
  font-weight: 700;
  color: #1e3a2f;
}

.manual-money-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16rpx;
  padding: 12rpx 0;
  min-height: 80rpx;
  border-bottom: 1rpx dashed #f1eee2;
  font-size: 26rpx;
}

.manual-money-row:last-child {
  border-bottom: none;
}

.manual-money-k {
  color: #6b6653;
}

.manual-money-v {
  font-size: 28rpx;
  font-weight: 700;
  color: #1e3a2f;
}

.manual-money-v.muted {
  font-size: 24rpx;
  color: #6b6653;
  font-weight: 500;
}

.manual-money-v.missing {
  font-size: 24rpx;
  color: #b4453a;
  font-weight: 600;
}

.manual-money-row.total .manual-money-k {
  font-weight: 600;
  color: #1e3a2f;
}

.manual-money-v.reimburse {
  font-size: 34rpx;
  font-weight: 800;
  color: #2f6b4f;
}

.manual-money-note {
  display: block;
  margin-top: 12rpx;
  padding: 10rpx 12rpx;
  border-radius: 10rpx;
  background: #fff8e6;
  border: 1rpx solid #f0dca8;
  font-size: 24rpx;
  line-height: 1.5;
  color: #8a5b00;
}

.manual-discard {
  display: block;
  text-align: center;
  padding: 24rpx 0;
  font-size: 24rpx;
  color: #6b6653;
}

.manual-footer {
  position: fixed;
  left: 0;
  right: 0;
  bottom: 0;
  padding: 16rpx 28rpx calc(16rpx + env(safe-area-inset-bottom));
  background: linear-gradient(to top, #fbfcf7 72%, rgba(251, 252, 247, 0));
}

.manual-reason {
  display: block;
  text-align: center;
  font-size: 24rpx;
  color: #b4453a;
  line-height: 1.4;
  margin-bottom: 8rpx;
}

.manual-save {
  width: 100%;
  height: 88rpx;
  line-height: 88rpx;
  border-radius: 20rpx;
  background: #1e3a2f;
  color: #f7f4e9;
  font-size: 30rpx;
  font-weight: 700;
}

.manual-save::after {
  border: none;
}

.manual-save.disabled {
  background: #dfe3d8;
  color: #98a094;
}

.manual-helper {
  display: block;
  text-align: center;
  font-size: 24rpx;
  color: #6b6653;
  line-height: 1.45;
  margin-top: 8rpx;
}

.manual-sheet-head {
  flex-direction: column;
  align-items: flex-start;
  gap: 4rpx;
}

.loading,
.empty {
  text-align: center;
  color: #6b6653;
  padding-top: 120rpx;
}

.empty-title {
  display: block;
  font-size: 30rpx;
  font-weight: 600;
  color: #1e3a2f;
}

.retry-link {
  display: block;
  margin-top: 24rpx;
  font-size: 22rpx;
  color: #7a5c28;
  text-decoration: underline;
}

.empty-desc {
  display: block;
  margin: 12rpx 0 32rpx;
  font-size: 24rpx;
  color: #6b6653;
  line-height: 1.5;
}

.empty-btn {
  width: 420rpx;
  margin: 0 auto;
}


/* 订单卡片一行：卡片横向滚动，「再传一笔」钉在这一行最右边 */
.tabs-row {
  display: flex;
  align-items: stretch;
  gap: 12rpx;
  margin-bottom: 16rpx;
}

.tabs {
  flex: 1;
  min-width: 0;
  white-space: nowrap;
}

.tab {
  display: inline-flex;
  flex-direction: row;
  align-items: center;
  gap: 10rpx;
  width: 280rpx;
  padding: 14rpx 16rpx;
  margin-right: 14rpx;
  border-radius: 20rpx;
  background: #fbfcf7;
  border: 2rpx solid #e2dcc9;
  box-sizing: border-box;
  vertical-align: top;
}

.tab-main {
  display: flex;
  flex-direction: column;
  gap: 4rpx;
  flex: 1;
  min-width: 0;
}

/* 每张卡都带缩略图：一眼对上原图，点小图直接看大图 */
.tab-thumb {
  width: 76rpx;
  height: 76rpx;
  flex: 0 0 76rpx;
  border-radius: 12rpx;
  border: 1rpx solid #e2dcc9;
  background: #e7e1cf;
}

/* 再传一笔：竖排小卡，跟订单卡片同一行、固定在这一行最右边 */
.side-add {
  flex: 0 0 64rpx;
  width: 64rpx;
  align-self: stretch;
  padding: 10rpx 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 1rpx;
  background: #1e3a2f;
  border-radius: 20rpx;
  box-shadow: 0 4rpx 12rpx rgba(30, 58, 47, 0.16);
}

.side-add-hover {
  background: #2f6b4f;
}

.side-add.busy {
  opacity: 0.6;
}

.side-add-plus {
  font-size: 40rpx;
  line-height: 1;
  color: #f4d58d;
}

.tab.active {
  border-color: #1e3a2f;
  box-shadow: inset 0 0 0 2rpx #1e3a2f;
}

.tab-channel {
  font-size: 20rpx;
  color: #6b6653;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.tab-channel.missing {
  color: #b4453a;
  font-weight: 600;
}

.tab-amount {
  font-size: 28rpx;
  font-weight: 700;
  color: #1e3a2f;
}

.tab-state {
  font-size: 20rpx;
  line-height: 1.4;
  color: #2f6b4f;
  word-break: break-all;
}

.summary {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  row-gap: 16rpx;
  background: #1e3a2f;
  border-radius: 24rpx;
  padding: 20rpx 10rpx;
  margin-bottom: 12rpx;
}

.summary-cell {
  min-width: 0;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 4rpx;
  padding: 0 10rpx;
}

.summary-k {
  font-size: 20rpx;
  line-height: 1.3;
  color: #c9cfc0;
  white-space: normal;
}

.summary-v {
  font-size: 28rpx;
  font-weight: 700;
  color: #f7f4e9;
  white-space: nowrap;
}

.summary-v.warn {
  color: #f0c88a;
}

.meta-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 4rpx 6rpx 12rpx;
}

.meta-text {
  font-size: 21rpx;
  color: #6b6653;
}

.meta-channel {
  font-size: 22rpx;
  color: #7a5c28;
  font-weight: 600;
}

.meta-channel.missing {
  color: #b4453a;
}

/* 渠道确认卡：渠道没定之前，这是页面上第一件要做的事 */
.channel-gate {
  background: #fdf3e3;
  border: 1rpx solid #e8c79a;
  border-radius: 20rpx;
  padding: 20rpx 22rpx;
  margin-bottom: 14rpx;
}

.channel-gate-title {
  display: block;
  font-size: 27rpx;
  font-weight: 700;
  color: #8a4a1d;
}

.channel-gate-desc {
  display: block;
  margin-top: 8rpx;
  font-size: 21rpx;
  color: #7a5a20;
  line-height: 1.55;
}

.channel-gate-btn {
  margin: 16rpx 0 4rpx;
  background: #b4453a;
  color: #fff;
  font-size: 24rpx;
  border-radius: 14rpx;
  line-height: 2.2;
}

.channel-gate-hint {
  display: block;
  margin-top: 8rpx;
  font-size: 19rpx;
  color: #8a7250;
  line-height: 1.5;
}

.channel-tip {
  display: block;
  margin-top: 14rpx;
  font-size: 19rpx;
  color: #8a7250;
  line-height: 1.5;
}

.warn-banner {
  background: #fbf1dd;
  border: 1rpx solid #efdcb8;
  border-radius: 16rpx;
  padding: 14rpx 16rpx;
  font-size: 21rpx;
  color: #7a5a20;
  line-height: 1.5;
  margin-bottom: 12rpx;
}

.warn-banner.small {
  font-size: 19rpx;
  margin: 12rpx 0 0;
}

.warn-line {
  display: block;
}

.lines {
  background: #fbfcf7;
  border: 1rpx solid #e2dcc9;
  border-radius: 24rpx;
  padding: 4rpx 20rpx;
}

.line {
  display: flex;
  align-items: center;
  gap: 10rpx;
  padding: 18rpx 0;
  border-bottom: 1rpx solid #efe9d9;
}

.line:last-child {
  border-bottom: none;
}

.line-main {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 4rpx;
}

.line-name {
  font-size: 25rpx;
  color: #26261f;
  line-height: 1.45;
  word-break: break-all;
}

.line-spec,
.line-packaging {
  font-size: 20rpx;
  line-height: 1.4;
  color: #5b5748;
}

.sheet-sku-packaging {
  display: block;
  margin-top: 8rpx;
  font-size: 21rpx;
  line-height: 1.4;
  color: #5b5748;
}

.picker-packaging {
  display: block;
  font-size: 19rpx;
  line-height: 1.35;
  color: #6b6653;
}

.line-meta {
  font-size: 20rpx;
  color: #6b6653;
}

.edited {
  color: #a8742a;
}

.line-spec-warn {
  font-size: 19rpx;
  color: #b4453a;
  line-height: 1.4;
}

.spec-warn-box {
  margin: 10rpx 0 0;
  padding: 12rpx 14rpx;
  background: #fdf0ee;
  border: 1rpx solid #f0cdc7;
  border-radius: 14rpx;
}

.spec-warn-text {
  display: block;
  font-size: 20rpx;
  color: #8f3128;
  line-height: 1.5;
}

.spec-warn-action {
  display: block;
  margin-top: 8rpx;
  font-size: 20rpx;
  color: #b4453a;
  font-weight: 600;
}

.line-amount {
  font-size: 24rpx;
  color: #26261f;
  min-width: 96rpx;
  text-align: right;
}

.state {
  font-size: 19rpx;
  padding: 4rpx 10rpx;
  border-radius: 8rpx;
  white-space: nowrap;
}

.state.matched {
  background: #e8f0e6;
  color: #2f6b4f;
}

/* 靠原料/模型推出来的匹配：不拦人，但让人一眼看出这是猜的（2026-11-05） */
.state.matched-review {
  background: #fbf1dd;
  color: #a8742a;
}

.state.personal {
  background: #f0f0ea;
  color: #7b7663;
}

.state.unmatched {
  background: #f8e9e6;
  color: #b4453a;
}

/* 「选商品」会卡住整笔生成、必须动手，和「待确认」（浅底、看一眼就行）分开：
   同一个浅底黄太难分辨，这里改成实心色块（2026-11-06 老板反馈） */
.state.needs-sku {
  background: #8a5a1e;
  color: #fdf6e8;
}

.chev {
  color: #b9b2a0;
  font-size: 26rpx;
}

.footer {
  position: fixed;
  left: 0;
  right: 0;
  bottom: 0;
  padding: 16rpx 24rpx calc(16rpx + env(safe-area-inset-bottom));
  background: linear-gradient(to top, #f3eddd 75%, rgba(243, 237, 221, 0));
}

/* 按钮下方那一行：左「放弃」，右「合计」，两头分开 */
.footer-links {
  display: flex;
  justify-content: space-between;
  align-items: baseline;
  margin-top: 10rpx;
  padding: 0 6rpx;
}

.footer-total {
  display: flex;
  justify-content: flex-end;
  align-items: baseline;
  gap: 24rpx;
  font-size: 22rpx;
  color: #6b6653;
  text-align: right;
}

/* 统计行和金额同一侧靠右：金额是主角，永远不压缩 */
.footer-label {
  flex: 0 1 auto;
  min-width: 0;
}

.footer-amount {
  flex: none;
  font-weight: 700;
  color: #26261f;
}

.primary-btn {
  height: 88rpx;
  line-height: 88rpx;
  border-radius: 22rpx;
  background: #1e3a2f;
  color: #f7f4e9;
  font-size: 28rpx;
  font-weight: 600;
}

.primary-btn[disabled] {
  background: #d9d4c4;
  color: #8d8877;
}

.discard {
  font-size: 22rpx;
  color: #b4453a;
}

.sheet-mask {
  position: fixed;
  inset: 0;
  background: rgba(23, 48, 38, 0.4);
  z-index: 20;
  display: flex;
  align-items: flex-end;
}

.sheet {
  width: 100%;
  background: #f3eddd;
  border-radius: 28rpx 28rpx 0 0;
  padding: 24rpx 24rpx calc(28rpx + env(safe-area-inset-bottom));
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  gap: 14rpx;
}

.sheet-title {
  font-size: 28rpx;
  font-weight: 700;
  color: #1e3a2f;
}

.sheet-sub {
  font-size: 21rpx;
  color: #6b6653;
  line-height: 1.5;
}
.sheet-warn {
  display: block;
  margin-top: 12rpx;
  padding: 12rpx 16rpx;
  font-size: 21rpx;
  color: #8a4a33;
  background: #fdf1ea;
  border-radius: 12rpx;
  line-height: 1.5;
}

.field {
  display: flex;
  align-items: center;
  gap: 12rpx;
  background: #fbfcf7;
  border: 1rpx solid #e2dcc9;
  border-radius: 16rpx;
  padding: 14rpx 18rpx;
}

.field.tap {
  justify-content: space-between;
}

.field-label {
  font-size: 22rpx;
  color: #6b6653;
  white-space: nowrap;
}

.field-input {
  flex: 1;
  font-size: 26rpx;
  color: #26261f;
  text-align: right;
}

.field-hint {
  font-size: 20rpx;
  color: #8a8574;
}

.field-value {
  font-size: 24rpx;
  color: #1e3a2f;
  font-weight: 600;
}

.field-value.warn {
  color: #b4453a;
}

.sheet-actions {
  display: flex;
  gap: 16rpx;
  margin-top: 6rpx;
}

.ghost-btn {
  flex: 1;
  height: 80rpx;
  line-height: 80rpx;
  border-radius: 20rpx;
  background: transparent;
  border: 1rpx solid #e2dcc9;
  color: #1e3a2f;
  font-size: 26rpx;
}

.sheet-actions .primary-btn {
  flex: 1;
  height: 80rpx;
  line-height: 80rpx;
  font-size: 26rpx;
}

.picker-list {
  max-height: 52vh;
}

.picker-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8rpx;
  padding: 16rpx 4rpx;
  border-bottom: 1rpx solid #efe9d9;
}

.picker-name {
  display: block;
  font-size: 25rpx;
  color: #26261f;
}

.picker-sub {
  display: block;
  margin-top: 4rpx;
  font-size: 19rpx;
  color: #6b6653;
}

.picker-go {
  font-size: 22rpx;
  color: #7a5c28;
  font-weight: 600;
}

/* 新建采购商品：不是商品行，用底色卡片 + 圆形加号单独成块 */
.picker-create {
  margin: 22rpx 0 4rpx;
  padding: 20rpx;
  display: flex;
  align-items: center;
  justify-content: space-between;
  background: #f2e6c6;
  border: 1rpx solid #dcc493;
  border-radius: 18rpx;
}

.picker-create-main {
  display: flex;
  align-items: center;
  gap: 12rpx;
}

.picker-create-plus {
  flex: none;
  width: 34rpx;
  height: 34rpx;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: 50%;
  background: #7a5c28;
  color: #f7f4e9;
  font-size: 24rpx;
  font-weight: 700;
}

.picker-create-name {
  font-size: 25rpx;
  font-weight: 600;
  color: #6b4d16;
}

.picker-create-go {
  font-size: 21rpx;
  color: #7a5c28;
  font-weight: 600;
}

/* 费用区：商品小计 + 运费 + 包装费 = 实付 */
.fees {
  margin-top: 14rpx;
  background: #fbfcf7;
  border: 1rpx solid #e2dcc9;
  border-radius: 24rpx;
  padding: 18rpx 20rpx 16rpx;
}

.fees-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 4rpx;
}

.fees-title {
  font-size: 23rpx;
  font-weight: 700;
  color: #1e3a2f;
}

.fees-action {
  font-size: 21rpx;
  color: #7a5c28;
  font-weight: 600;
}

.fee-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 10rpx 0;
  border-bottom: 1rpx dashed #efe9d9;
}

.fee-row.total {
  border-bottom: none;
  padding-top: 12rpx;
}

.fee-k {
  font-size: 22rpx;
  color: #6b6653;
}

.fee-v {
  font-size: 24rpx;
  color: #26261f;
  font-weight: 600;
}

.fee-row.total .fee-v {
  font-size: 27rpx;
  color: #1e3a2f;
}

.fee-v.missing {
  color: #a8742a;
  font-weight: 600;
}

.fee-origin {
  display: block;
  margin-top: 8rpx;
  font-size: 19rpx;
  color: #a8742a;
  line-height: 1.5;
}

/* 这行只在「要员工动手」时出现，所以直接就是提醒色 */
.fee-check {
  margin-top: 10rpx;
  padding: 12rpx 14rpx;
  border-radius: 12rpx;
  background: #fbf1dd;
  border: 1rpx solid #efdcb8;
  font-size: 20rpx;
  color: #7a5a20;
  line-height: 1.55;
}

.fee-gap-line {
  display: block;
  padding: 2rpx 4rpx;
  font-size: 21rpx;
  color: #6b6653;
  line-height: 1.5;
}

/* ---------- 改一行（2026-11-05 改版） ---------- */
/* 弹窗本体还是 .sheet 那套样式，外面套一层可滚动容器（键盘弹起来够用） */
.sheet-scroll {
  width: 100%;
  max-height: 86vh;
  background: #f3eddd;
  border-radius: 28rpx 28rpx 0 0;
}

.sheet-inner {
  background: transparent;
  border-radius: 0;
}

.sheet-grab {
  width: 68rpx;
  height: 8rpx;
  border-radius: 99rpx;
  background: #d8cfb6;
  margin: -6rpx auto 6rpx;
}

.sheet-head {
  display: flex;
  align-items: flex-start;
  gap: 16rpx;
  margin-bottom: 2rpx;
}

.name-wrap {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 8rpx;
}

.name-input {
  flex: 1;
  min-width: 0;
  font-size: 30rpx;
  font-weight: 700;
  color: #1e3a2f;
  border-bottom: 1rpx dashed #cfc5ab;
  padding-bottom: 6rpx;
}

/* 名字长的时候缩一号，尽量在一行里看全（输入框不能换行） */
.name-input.compact {
  font-size: 24rpx;
}

.name-placeholder {
  color: #b6ae98;
  font-weight: 500;
}

.name-pen {
  font-size: 20rpx;
  color: #a09a86;
}

.personal-box {
  flex: none;
  display: flex;
  align-items: center;
  gap: 8rpx;
  margin-top: 2rpx;
}

.personal-label {
  font-size: 21rpx;
  color: #6b6653;
}

.personal-switch {
  transform: scale(0.72);
  transform-origin: right center;
}

.sku-row .field-value {
  flex: 1;
  text-align: right;
}

/* 个人采购：不生成记录，就不该还能点开选商品 */
.sku-row.muted {
  background: #f3f2e9;
}

.muted-text {
  color: #8a8574 !important;
  font-weight: 500 !important;
}

.field-sub {
  font-size: 21rpx;
  font-weight: 500;
  color: #8a8574;
}

.rename-hint {
  display: block;
  font-size: 20rpx;
  color: #8a8574;
  line-height: 1.5;
  padding: 0 6rpx;
  margin-top: -6rpx;
}

.amount-card {
  background: #fbfcf7;
  border: 1rpx solid #e2dcc9;
  border-radius: 16rpx;
  overflow: hidden;
}

.amount-grid {
  display: flex;
}

.amount-cell {
  flex: 1;
  min-width: 0;
  padding: 16rpx 18rpx 18rpx;
}

.amount-cell + .amount-cell {
  border-left: 1rpx solid #ece5d2;
}

.amount-label {
  display: block;
  font-size: 21rpx;
  color: #6b6653;
  margin-bottom: 10rpx;
}

.stepper {
  display: flex;
  align-items: center;
}

.step-btn {
  width: 54rpx;
  height: 54rpx;
  border-radius: 12rpx;
  background: #eee7d4;
  color: #4a5b50;
  font-size: 32rpx;
  line-height: 54rpx;
  text-align: center;
}

.step-btn-hover {
  background: #e3dbc4;
}

.step-input {
  width: 76rpx;
  text-align: center;
  font-size: 30rpx;
  font-weight: 700;
  color: #26261f;
}

.unit-chip {
  font-size: 22rpx;
  color: #6b6653;
  padding: 8rpx 14rpx;
  margin-left: 6rpx;
  border: 1rpx solid #e2dcc9;
  border-radius: 8rpx;
  background: #f6f1e2;
  white-space: nowrap;
}

.price-line {
  display: flex;
  align-items: baseline;
  gap: 4rpx;
}

.price-symbol {
  font-size: 22rpx;
  color: #6b6653;
}

.price-input {
  flex: 1;
  min-width: 0;
  font-size: 34rpx;
  font-weight: 700;
  color: #26261f;
}

.check-line {
  display: flex;
  align-items: center;
  gap: 12rpx;
  border-top: 1rpx solid #ece5d2;
  background: #f7f9f2;
  padding: 12rpx 18rpx;
  font-size: 20rpx;
  color: #4f7a62;
}

.check-line.bad {
  background: #fbf1dd;
  color: #a8742a;
}

.check-text {
  flex: 1;
  min-width: 0;
}

.check-grams {
  flex: none;
  color: #6b6653;
}

.check-fix {
  flex: none;
  color: #a8742a;
  font-weight: 600;
}

.picker-main {
  flex: 1;
  min-width: 0;
}

.picker-model {
  font-size: 20rpx;
  font-weight: 400;
  color: #8a8574;
}

.picker-current {
  font-size: 20rpx;
  color: #2f6b4f;
}

.cascade {
  display: flex;
  height: 46vh;
  gap: 10rpx;
}

.cascade-left {
  width: 40%;
  flex: none;
  background: #f7f2e3;
  border-radius: 14rpx;
  border: 1rpx solid #e6dfc9;
  box-sizing: border-box;
}

.cascade-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8rpx;
  padding: 18rpx 14rpx;
  border-bottom: 1rpx solid #efe8d6;
}

.cascade-item.active {
  background: #fbfcf7;
  border-left: 6rpx solid #2f6b4f;
  padding-left: 8rpx;
}

.cascade-name {
  font-size: 24rpx;
  color: #1e3a2f;
  flex: 1;
  min-width: 0;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.cascade-item.active .cascade-name {
  font-weight: 700;
}

.cascade-count {
  flex: none;
  font-size: 19rpx;
  color: #8a8574;
}

/* 这个渠道下没有商品：数字淡掉，别让人以为漏加载了
   ⚠️ 类名别叫 empty：本页 .empty（第 1581 行）是整页空状态，带 padding-top: 120rpx，
   撞上会把这一行撑高成 2.5 倍（2026-11-06 修） */
.cascade-count.zero {
  color: #c8c2b1;
}

.cascade-right {
  flex: 1;
  min-width: 0;
}

.cascade-empty {
  padding: 40rpx 10rpx;
  text-align: center;
  font-size: 22rpx;
  color: #8a8574;
}

.cascade-empty-hint {
  display: block;
  margin-top: 10rpx;
  font-size: 20rpx;
  line-height: 1.5;
  color: #a9a495;
}

.picker-context {
  background: #f7f2e3;
  border: 1rpx solid #e6dfc9;
  border-radius: 14rpx;
  padding: 12rpx 16rpx;
}

.picker-context-head {
  display: flex;
  align-items: baseline;
  gap: 10rpx;
}

.picker-context-label {
  flex: none;
  font-size: 20rpx;
  color: #8a8574;
}

.picker-context-name {
  flex: 1;
  min-width: 0;
  font-size: 25rpx;
  font-weight: 700;
  color: #1e3a2f;
  line-height: 1.4;
}

.picker-context-meta {
  display: block;
  margin-top: 6rpx;
  font-size: 20rpx;
  color: #6b6653;
}

/* 这笔是哪个渠道：抽屉里只列这一家的商品，写出来免得人以为商品少了 */
.picker-channel-tag {
  display: inline-block;
  margin-top: 8rpx;
  padding: 3rpx 12rpx;
  border-radius: 999rpx;
  background: #1e3a2f;
  color: #f7f2e3;
  font-size: 19rpx;
}

.picker-search-wrap {
  display: flex;
  align-items: center;
  gap: 10rpx;
  background: #fbfcf7;
  border: 1rpx solid #e2dcc9;
  border-radius: 16rpx;
  padding: 10rpx 16rpx;
}

.picker-search {
  flex: 1;
  min-width: 0;
  font-size: 24rpx;
  color: #26261f;
}

.picker-search-clear {
  flex: none;
  font-size: 20rpx;
  color: #8a8574;
}

.unit-grid {
  display: flex;
  flex-wrap: wrap;
  gap: 16rpx;
  margin-top: 6rpx;
}

.unit-option {
  min-width: 108rpx;
  text-align: center;
  padding: 18rpx 0;
  border-radius: 14rpx;
  border: 1rpx solid #e2dcc9;
  background: #fbfcf7;
  font-size: 26rpx;
  color: #26261f;
}

.unit-option.active {
  border-color: #2f6b4f;
  background: #e8f0e6;
  color: #2f6b4f;
  font-weight: 600;
}

.manual-line-add {
  margin: 16rpx 28rpx 0;
  padding: 18rpx;
  border-radius: 14rpx;
  border: 1rpx dashed #b9b29d;
  text-align: center;
  font-size: 26rpx;
  color: #1e3a2f;
  background: #fbf9f0;
}

.delete-line {
  display: block;
  margin: 8rpx 0 0;
  padding: 18rpx;
  text-align: center;
  font-size: 26rpx;
  color: #b4453a;
}

.warn-action {
  margin-top: 10rpx;
  font-size: 24rpx;
  color: #2f6b4f;
  font-weight: 600;
}

.order-info-row {
  margin: 10rpx 28rpx 0;
  padding: 16rpx 20rpx;
  border-radius: 12rpx;
  background: #f7f5ec;
  display: flex;
  justify-content: space-between;
  gap: 16rpx;
  font-size: 23rpx;
  color: #5b5748;
}

.order-info-edit {
  color: #2f6b4f;
  flex-shrink: 0;
}
</style>
