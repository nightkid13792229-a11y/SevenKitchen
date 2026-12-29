<template>
  <view class="detail-page">
    <!-- 加载状态 -->
    <view v-if="loading" class="loading-state">
      <text>加载中...</text>
    </view>

    <!-- 详情内容 -->
    <view v-else-if="taskDetail" class="detail-content">
      <!-- 任务标题 -->
      <view class="task-title-section">
        <text class="recipe-name">{{ taskDetail.recipeName }} v{{ taskDetail.recipeVersion }}</text>
        <text v-if="isTastingPackTask" class="tasting-badge">试吃装制作单</text>
        <text v-else-if="isSelfUseOnlyTask" class="tasting-badge">内部自用单</text>
        <text class="pot-info">第 {{ taskDetail.currentPotNumber }} 锅 / 共 {{ taskDetail.totalPots }} 锅</text>
        <view class="status-badge" :class="taskDetail.status.toLowerCase()">
          <text>{{ statusText }}</text>
        </view>
      </view>

      <!-- 基本信息 -->
      <view class="section">
        <view class="section-title">基本信息</view>
        <view class="info-row">
          <text class="label">生产日期：</text>
          <text class="value">{{ taskDetail.productionDate }}</text>
        </view>
        <view class="info-row">
          <text class="label">食谱：</text>
          <text class="value">{{ taskDetail.recipeName }} v{{ taskDetail.recipeVersion }}</text>
        </view>
        <view class="info-row">
          <text class="label">本锅制作量：</text>
          <text class="value">{{ formatWeightG(taskDetail.totalProductionG) }}</text>
        </view>
        <view v-if="isTastingPackTask" class="info-row">
          <text class="label">分装计划：</text>
          <text class="value tasting-spec-text">
            {{ stockPortionPlan?.packageSpecG || 100 }}g × {{ stockPortionPlan?.packageCount || 40 }} 袋（完工自动入试吃袋库存）
          </text>
        </view>
        <view v-else class="info-row">
          <text class="label">关联订单：</text>
          <text class="value">{{ formatAssociatedOrderIds(taskDetail.orderItems) }}</text>
        </view>
        <view class="info-row">
          <text class="label">状态：</text>
          <text class="value">{{ statusText }}</text>
        </view>
        <view class="info-row">
          <text class="label">创建时间：</text>
          <text class="value">{{ taskDetail.createdAt }}</text>
        </view>
        <view v-if="taskDetail.status === 'COMPLETED' && taskDetail.completedAt" class="info-row">
          <text class="label">完成时间：</text>
          <text class="value">{{ taskDetail.completedAt }}</text>
        </view>
      </view>

      <!-- P1-5：排产补剂自动换款摘要 -->
      <view
        v-if="taskDetail.supplementSwitches && taskDetail.supplementSwitches.length > 0"
        class="section supplement-switch-banner"
      >
        <view class="section-title supplement-switch-title">本锅补剂已自动替换</view>
        <view
          v-for="(sw, sIdx) in taskDetail.supplementSwitches"
          :key="sIdx"
          class="supplement-switch-row"
        >
          <text class="supplement-switch-main">{{ sw.fromName }} → {{ sw.toName }}</text>
          <text v-if="sw.reason" class="supplement-switch-reason">{{ sw.reason }}</text>
        </view>
      </view>

      <!-- 试吃装批量备货：不绑定单客/狗狗，展示统一 100g 装袋计划 -->
      <view v-if="isTastingPackTask" class="section tasting-portion-card">
        <view class="section-title">试吃装分装计划</view>
        <view class="tasting-portion-summary">
          <text class="tasting-portion-main">
            {{ stockPortionPlan?.packageSpecG || 100 }}g / 袋 × {{ stockPortionPlan?.packageCount || 40 }} 袋
          </text>
          <text class="tasting-portion-sub">
            无需区分顾客与狗狗；成品按 100g 独立真空袋分装，完工后自动入试吃袋库存并唤醒待发试吃订单。
          </text>
        </view>
      </view>

      <!-- 订单分装信息（按订单展示） -->
      <view v-else class="section">
        <view class="section-title">订单分装信息</view>
        <view v-for="order in taskDetail.orderItems" :key="order.orderItemId" class="order-item">
          <view class="order-header">
            <text class="order-id">订单 {{ order.orderNo || formatShortOrderId(order.orderId) }}</text>
            <text v-if="order.requiresSousVide" class="sous-vide-tag">★ 低温慢煮</text>
          </view>
          <!-- P1-5：狗狗档案结构化过敏原醒目提醒（不依赖顾客备注） -->
          <view
            v-if="order.dogAllergens && order.dogAllergens.length > 0"
            class="customer-note is-allergy"
          >
            <text class="customer-note-label">档案过敏</text>
            <text class="customer-note-text">{{ order.dogAllergens.join('、') }}</text>
          </view>
          <!-- 过敏 / 分装要求放到订单块最上面，不能让它在最后一行被忽略 -->
          <view
            v-if="order.customerNote"
            class="customer-note"
            :class="{ 'is-allergy': isAllergyNote(order.customerNote) }"
          >
            <text class="customer-note-label">
              {{ isAllergyNote(order.customerNote) ? '过敏提醒' : '顾客备注' }}
            </text>
            <text class="customer-note-text">{{ order.customerNote }}</text>
          </view>
          <view class="order-info">
            <view class="info-row">
              <text class="label">订单总净重：</text>
              <text class="value">{{ formatWeightG(getOrderTotalNetWeight(order)) }}</text>
            </view>
            <view v-if="hasPackagePlan(order)" class="info-row">
              <text class="label">订单分装：</text>
              <text class="value package-plan-text">{{ formatPackagePlan(order) }}</text>
            </view>
            <template v-else>
              <view class="info-row">
                <text class="label">订单规格：</text>
                <text class="value">{{ order.packageSpecG }}g/袋</text>
              </view>
              <view class="info-row">
                <text class="label">订单袋数：</text>
                <text class="value">{{ order.packageCount }}袋</text>
              </view>
            </template>
            <view class="info-row">
              <text class="label">狗狗：</text>
              <text class="value">{{ order.dogName }}</text>
            </view>
            <view v-if="order.recipientName" class="info-row">
              <text class="label">收货人：</text>
              <text class="value">{{ order.recipientName }}（{{ order.recipientCity }}）</text>
            </view>
            <view v-if="order.adminRemark" class="info-row">
              <text class="label">内部备注：</text>
              <text class="value remark-text">{{ order.adminRemark }}</text>
            </view>
          </view>
        </view>
      </view>

      <!-- 完成后的生产结果 -->
      <view v-if="taskDetail.status === 'COMPLETED'" class="section">
        <view class="section-title">生产结果</view>
        <view class="result-panel" :class="resultStatusClass">
          <view class="result-header">
            <text class="result-title">{{ resultStatusText }}</text>
            <text v-if="resultDeltaText" class="result-delta">{{ resultDeltaText }}</text>
          </view>
          <view class="info-row">
            <text class="label">计划产出：</text>
            <text class="value">{{ formatWeightG(taskDetail.totalProductionG) }}</text>
          </view>
          <view class="info-row">
            <text class="label">实际产出：</text>
            <text class="value">{{ formatWeightG(taskDetail.actualOutputG || taskDetail.totalProductionG) }}</text>
          </view>
        </view>

        <view v-if="resultPhotos.length > 0" class="result-photos">
          <view class="result-photo-title">
            {{ isShowingSharedResultPhotos ? `生产照片（共用${sharedPhotoSourceLabel}）` : '生产照片' }}
          </view>
          <view class="photos-preview">
            <view v-for="(photo, index) in resultPhotos" :key="'result-'+index" class="photo-item">
              <image :src="photo" mode="aspectFill" class="photo-image" @tap="previewPhoto(photo)" />
            </view>
          </view>
        </view>

        <!-- 本锅已记录的顺手自用（追溯展示） -->
        <view v-if="recordedSelfUseItems.length > 0" class="self-use-recorded-box">
          <view class="self-use-recorded-head">
            <text class="self-use-recorded-title">本锅顺手自用记录</text>
            <text class="self-use-recorded-meta">免审批 · 不进顾客成本</text>
          </view>
          <view
            v-for="item in recordedSelfUseItems"
            :key="item.id"
            class="self-use-recorded-row"
          >
            <text class="self-use-recorded-name">{{ item.ingredientName }}</text>
            <text class="self-use-recorded-delta">{{ item.deltaG }}{{ item.stockUnitLabel }}</text>
          </view>
        </view>

        <!-- 完工成功但顺手自用提交失败时的重试区（保留原数字、防重幂等） -->
        <view v-if="selfUseRetryPending && selectedSelfUseEntries.length > 0" class="self-use-retry-box">
          <view class="self-use-retry-title">顺手自用暂未记上，数字已保留</view>
          <view class="self-use-retry-desc">
            {{ selfUseRetryError || '网络波动导致内部领用未提交，点击下方重试不会重复扣减。' }}
          </view>
          <view class="self-use-retry-list">
            <text
              v-for="entry in selectedSelfUseEntries"
              :key="'retry-' + entry.ingredientId"
              class="self-use-retry-chip"
            >
              {{ entry.name }} -{{ entry.quantity }}{{ entry.unit }}
            </text>
          </view>
          <button
            class="self-use-retry-btn"
            :disabled="retryingSelfUse"
            @tap="retryPendingSelfUse"
          >
            {{ retryingSelfUse ? '重试提交中...' : '重试提交顺手自用' }}
          </button>
        </view>
      </view>

      <!-- 原料清单 -->
      <view v-if="taskDetail.recipeSnapshot?.items && taskDetail.recipeSnapshot.items.length > 0" class="section">
        <view class="section-title-row">
          <text class="section-title">原料清单（{{ totalIngredientCount }}）</text>
          <button
            v-if="canSwitchSupplements"
            class="refresh-supp-btn"
            :disabled="switchingSupplements"
            @tap="handleRefreshSupplements"
          >
            {{ switchingSupplements ? '切换中...' : '刷新切换停采补剂' }}
          </button>
        </view>
        <view class="ingredients-list">
          <view
            v-for="ingredient in parsedIngredients"
            :key="ingredient.id"
            class="ingredient-item"
          >
            <text v-if="ingredient.type" class="ingredient-type" :class="getTypeClass(ingredient.type)">[{{ ingredient.type }}]</text>
            <view class="ingredient-main">
              <text class="ingredient-name">{{ ingredient.name }} {{ ingredient.amount }}{{ ingredient.unit }}</text>
              <text v-if="ingredient.supplementMetaLine" class="ingredient-supp-meta">{{ ingredient.supplementMetaLine }}</text>
              <text v-if="ingredient.autoSwitchedFromName" class="ingredient-switched-tag">原配方：{{ ingredient.autoSwitchedFromName }}（已按等价组自动切换）</text>
              <text v-if="ingredient.rawPrepHint" class="ingredient-prep-hint">备料：{{ ingredient.rawPrepHint }}</text>
              <text v-if="ingredient.standardIngredientName" class="ingredient-standard-name">标准：{{ ingredient.standardIngredientName }}</text>
            </view>
            <text v-if="ingredient.method" class="ingredient-method">（{{ ingredient.method }}）</text>
            <text
              v-if="canSwitchSupplements && ingredient.isSupplement"
              class="switch-supp-link"
              @tap="handleSwitchSingleSupplement(ingredient)"
            >
              换新款
            </text>
          </view>
        </view>
        <view class="ingredients-note">
          <text>注：用量已包含生产损耗</text>
        </view>
        <view class="ingredients-summary">
          <text>食材类原料总重：{{ totalFoodIngredientWeight }}g</text>
        </view>
      </view>

      <!-- 备料照片上传（试吃装免备料拍照；常规鲜食至少 2 张、最多 5 张） -->
      <view v-if="taskDetail.status === 'IN_PROGRESS'" class="section">
        <template v-if="requiresPrepPhotos">
          <view class="section-title">
            {{ photosSatisfiedBySibling ? '备料照片（已复用，无需重传）' : '备料照片（必填，至少 2 张，最多 5 张）' }}
            <text class="photo-count">
              {{
                photosSatisfiedBySibling && uploadedPhotos.length === 0
                  ? `共用 ${sharedSiblingPhotos.length} 张`
                  : `已上传 ${uploadedPhotos.length}/${MAX_PHOTO_COUNT}`
              }}
            </text>
          </view>

        <!-- 同单拆锅共用提示与只读预览 -->
        <view v-if="photosSatisfiedBySibling && sharedSiblingPhotos.length > 0" class="shared-photos-card">
          <text class="shared-photos-banner">
            {{ sharedPhotoSourceLabel }}已上传 {{ sharedSiblingPhotos.length }} 张备料图，本锅自动共用，无需重复上传，可直接点击下方「完成制作」。
          </text>
          <view class="photos-preview shared-photos-grid">
            <view
              v-for="(photo, index) in sharedSiblingPhotos"
              :key="'shared-' + index"
              class="photo-item"
            >
              <image :src="photo" mode="aspectFill" class="photo-image" @tap="previewPhoto(photo)" />
              <view class="photo-shared-tag">
                <text>已复用</text>
              </view>
            </view>
          </view>
        </view>

        <!-- 本锅照片预览与上传区：已复用且本锅未额外上传时收起大上传框，避免习惯性重复传图 -->
        <view
          v-if="!photosSatisfiedBySibling || uploadedPhotos.length > 0 || uploadingPhotos.length > 0"
          class="photos-preview"
        >
          <!-- 已上传的照片 -->
          <view v-for="(photo, index) in uploadedPhotos" :key="'uploaded-'+index" class="photo-item">
            <image :src="photo" mode="aspectFill" class="photo-image" @tap="previewPhoto(photo)" />
            <view class="photo-delete" @tap="deletePhoto(index)">
              <text>×</text>
            </view>
          </view>

          <!-- 正在上传的照片：只显示 uploading，失败的照片单独显示，避免一块照片出现两次 -->
          <view
            v-for="task in uploadingPhotos.filter((task) => task.status === 'uploading')"
            :key="'uploading-'+task.id"
            class="photo-item photo-uploading"
          >
            <image :src="task.file" mode="aspectFill" class="photo-image uploading-placeholder" />
            <view class="uploading-overlay">
              <text class="uploading-text">上传中...</text>
            </view>
          </view>

          <!-- 上传失败的照片 -->
          <view
            v-for="task in uploadingPhotos.filter((task) => task.status === 'error')"
            :key="'error-'+task.id"
            class="photo-item"
          >
            <image :src="task.file" mode="aspectFill" class="photo-image error-placeholder" />
            <view class="error-overlay">
              <text class="error-text">{{ task.error || '上传失败' }}</text>
              <view class="retry-btn" @tap="retryUpload(task)">
                <text>重试</text>
              </view>
            </view>
          </view>

          <!-- 上传按钮（未满 5 张时显示） -->
          <view v-if="canUploadMore" class="photo-upload" @tap="choosePhoto">
            <text class="upload-icon">+</text>
            <text class="upload-text">上传照片</text>
          </view>
        </view>

        <view
          v-if="photosSatisfiedBySibling && uploadedPhotos.length === 0 && uploadingPhotos.length === 0"
          class="optional-upload-link"
          @tap="choosePhoto"
        >
          <text>如需额外补充本锅照片 ›</text>
        </view>

        <view class="photos-hint">
          <text v-if="photosSatisfiedBySibling">
            同一笔订单拆成多锅时只需上传一次备料图，订单详情与顾客端会自动展示，避免重复
          </text>
          <text v-else>支持从相册选择或拍照，自动压缩到200KB以内；至少上传 2 张才能完成制作</text>
        </view>
        </template>

        <view v-else-if="isSelfUseOnlyTask" class="tasting-no-photo-box">
          <text class="tasting-no-photo-title">内部自用单 · 免备料拍照</text>
          <text class="tasting-no-photo-hint">
            本锅全部为内部自用订单，无需上传备料照片，可直接点击下方「完成制作」。
          </text>
        </view>

        <view v-else class="tasting-no-photo-box">
          <text class="tasting-no-photo-title">试吃装批量备货 · 免备料拍照</text>
          <text class="tasting-no-photo-hint">
            直接填写本次实际装袋数量，点击底部「完成制作」即可自动入库。
          </text>
          <view class="actual-bags-row">
            <text class="actual-bags-label">实际装袋数（100g/袋）</text>
            <input
              v-model="actualBagsInput"
              class="actual-bags-input"
              type="number"
              placeholder="40"
            />
            <text class="actual-bags-unit">袋</text>
          </view>
        </view>

        <!-- 确认完成区域 -->
        <view class="complete-section">
          <view class="completion-panel">
            <view class="completion-title">生产结果</view>
            <view class="completion-options">
              <view
                class="completion-option"
                :class="{ active: completionResultStatus === 'NORMAL' }"
                @tap="selectCompletionResult('NORMAL')"
              >
                <text>正常完成</text>
              </view>
              <view
                class="completion-option"
                :class="{ active: completionResultStatus === 'SURPLUS' }"
                @tap="selectCompletionResult('SURPLUS')"
              >
                <text>有余量</text>
              </view>
              <view
                class="completion-option"
                :class="{ active: completionResultStatus === 'SHORTAGE' }"
                @tap="selectCompletionResult('SHORTAGE')"
              >
                <text>有缺口</text>
              </view>
            </view>
            <view v-if="completionResultStatus !== 'NORMAL'" class="completion-input-row">
              <text class="completion-input-label">{{ completionInputLabel }}</text>
              <input
                v-model="completionDeltaG"
                class="completion-input"
                type="digit"
                :placeholder="completionInputPlaceholder"
                placeholder-class="completion-placeholder"
              />
              <text class="completion-input-unit">g</text>
            </view>
          </view>

          <!-- 顺手自用了原料？（可选，默认收起，不影响正常完工节奏） -->
          <view class="self-use-card" :class="{ active: selfUseOpen || selectedSelfUseCount > 0 }">
            <view class="self-use-header" @tap="toggleSelfUsePanel">
              <view class="self-use-header-left">
                <text class="self-use-title">顺手自用了原料？（可选）</text>
                <text v-if="selectedSelfUseCount > 0" class="self-use-badge">
                  已记 {{ selectedSelfUseCount }} 项
                </text>
              </view>
              <text class="self-use-toggle">{{ selfUseOpen ? '收起 ▲' : '展开 ▼' }}</text>
            </view>

            <view v-if="!selfUseOpen" class="self-use-collapsed-hint">
              没拿直接忽略点下方完工即可；展开可记本锅或锅外其他原料。
            </view>

            <view v-else class="self-use-body">
              <text class="self-use-desc">
                只列本锅食材（免找直接点）；若顺手拿了鸡蛋等锅外原料，点下方「添加其他原料」即可（免审批 · 不进顾客成本）。
              </text>

              <view v-if="potSelfUseItems.length > 0" class="self-use-group">
                <text class="self-use-group-title">本锅食材</text>
                <view
                  v-for="item in potSelfUseItems"
                  :key="'pot-' + item.ingredientId"
                  class="self-use-item-card"
                >
                  <view class="self-use-item-top">
                    <text class="self-use-item-name">{{ item.name }}</text>
                    <view class="self-use-input-wrap">
                      <input
                        class="self-use-input"
                        type="digit"
                        :value="selfUseAmounts[item.ingredientId] || ''"
                        placeholder="0"
                        @input="onSelfUseAmountInput(item.ingredientId, $event)"
                      />
                      <text class="self-use-unit">{{ item.unit }}</text>
                    </view>
                  </view>
                  <view class="self-use-quick-row">
                    <text class="self-use-quick-label">快填：</text>
                    <view
                      v-for="qVal in item.quickVals"
                      :key="'pq-' + item.ingredientId + '-' + qVal"
                      class="self-use-quick-chip"
                      @tap="setSelfUseAmount(item.ingredientId, qVal)"
                    >
                      <text>{{ qVal }}{{ item.unit }}</text>
                    </view>
                  </view>
                </view>
              </view>

              <view v-if="extraSelfUseItems.length > 0" class="self-use-group">
                <text class="self-use-group-title extra">非本锅顺手拿的其他原料</text>
                <view
                  v-for="item in extraSelfUseItems"
                  :key="'extra-' + item.ingredientId"
                  class="self-use-item-card extra"
                >
                  <view class="self-use-item-top">
                    <view class="self-use-extra-name-wrap">
                      <text class="self-use-item-name">{{ item.name }}</text>
                      <text class="self-use-remove" @tap="removeExtraSelfUseItem(item.ingredientId)">删除</text>
                    </view>
                    <view class="self-use-input-wrap">
                      <input
                        class="self-use-input"
                        type="digit"
                        :value="selfUseAmounts[item.ingredientId] || ''"
                        placeholder="0"
                        @input="onSelfUseAmountInput(item.ingredientId, $event)"
                      />
                      <text class="self-use-unit">{{ item.unit }}</text>
                    </view>
                  </view>
                  <view class="self-use-quick-row">
                    <text class="self-use-quick-label">快填：</text>
                    <view
                      v-for="qVal in item.quickVals"
                      :key="'eq-' + item.ingredientId + '-' + qVal"
                      class="self-use-quick-chip"
                      @tap="setSelfUseAmount(item.ingredientId, qVal)"
                    >
                      <text>{{ qVal }}{{ item.unit }}</text>
                    </view>
                  </view>
                </view>
              </view>

              <button class="self-use-add-btn" @tap="openSelfUsePicker">
                ＋ 添加非本锅的其他原料（如鸡蛋、胡萝卜等）
              </button>
            </view>
          </view>
        </view>
      </view>

      <!-- 锅外其他原料选择器半屏抽屉 -->
      <view v-if="selfUsePickerOpen" class="picker-mask" @tap="closeSelfUsePicker">
        <view class="picker-drawer" @tap.stop>
          <view class="picker-head">
            <text class="picker-title">选择其他顺手拿的原料</text>
            <text class="picker-close" @tap="closeSelfUsePicker">关闭</text>
          </view>
          <input
            v-model="selfUsePickerKeyword"
            class="picker-search"
            placeholder="搜索全部在用原料（如：鸡蛋、胡萝卜、三文鱼…）"
          />
          <view class="picker-tabs">
            <view
              v-for="tab in selfUsePickerTypes"
              :key="tab.value"
              class="picker-tab"
              :class="{ active: selfUsePickerType === tab.value }"
              @tap="selfUsePickerType = tab.value"
            >
              <text>{{ tab.label }}</text>
            </view>
          </view>
          <scroll-view scroll-y class="picker-list">
            <view v-if="selfUseCatalogLoading" class="picker-empty">正在加载原料目录…</view>
            <view v-else-if="selfUsePickerCandidates.length === 0" class="picker-empty">没找到匹配原料</view>
            <view
              v-else
              v-for="item in selfUsePickerCandidates"
              :key="'pick-' + item.ingredientId"
              class="picker-row"
              @tap="pickExtraSelfUseItem(item)"
            >
              <view class="picker-row-left">
                <text class="picker-type-tag">{{ formatQuickUseTypeLabel(item.type) }}</text>
                <text class="picker-name">{{ item.name }}</text>
              </view>
              <text class="picker-stock">
                在库 {{ formatSelfUseStock(item.onHandQuantityG) }}{{ item.stockUnitLabel }} ＋
              </text>
            </view>
          </scroll-view>
        </view>
      </view>

      <!-- 固定底栏：开始 / 完成 / 打印都放在手指够得到的地方 -->
      <view class="bottom-action-bar">
        <text v-if="completeHint" class="bar-hint">{{ completeHint }}</text>
        <view class="bar-buttons">
          <button
            v-if="taskDetail.status === 'PENDING'"
            class="bar-primary"
            :disabled="starting"
            @tap="startProduction"
          >
            {{ starting ? '开始中...' : '开始制作' }}
          </button>
          <button
            v-else-if="taskDetail.status === 'IN_PROGRESS'"
            class="bar-primary"
            :disabled="!canSubmitCompletion"
            @tap="completeTask"
          >
            {{
              isCompleting
                ? '提交中...'
                : selectedSelfUseCount > 0
                  ? `完成制作（含 ${selectedSelfUseCount} 项顺手自用）`
                  : '完成制作'
            }}
          </button>
          <button v-else class="bar-primary" @tap="printLabel">打印标签</button>

          <button class="bar-secondary" @tap="printTask">打印制作单</button>
        </view>
      </view>
    </view>

    <!-- 错误状态：先给重试，再给返回，不能只让员工退出去 -->
    <view v-else class="error-state">
      <text class="error-text">{{ loadError || '加载失败' }}</text>
      <view class="error-actions">
        <button class="retry-btn" @tap="loadTaskDetail">重试</button>
        <button class="back-btn" @tap="goBack">返回</button>
      </view>
    </view>
  </view>
</template>

<script setup lang="ts">
import { ref, computed, onMounted } from 'vue';
import {
  getPackagingUnits,
  startProductionTask,
  completeProductionTask,
  deleteProductionPhoto,
  switchUnitSupplements,
  type CompleteProductionTaskPayload,
  type ProductionResultStatus,
} from './api/production';
import { getBaseUrl } from '../../utils/config';
import { calculateSupplementAmountForProduction } from '../../utils/supplement-nutrients';
import { hasAllergyText as isAllergyNote } from './utils/note';
import { formatWeightG } from './utils/format';
import { resolveUploadErrorMessage } from './utils/upload-error';
import {
  createInternalUseBatch,
  formatQuickUseTypeLabel,
  generateInternalUseRequestId,
  getPackagingUnitInternalUse,
  getQuickFillValues,
  getQuickUseCatalog,
  type InternalUseRecordItem,
  type QuickUseCatalogItem,
} from '../../utils/staff-internal-use';

// 格式化函数
function formatDecimal(value: number | null | undefined, decimals: number = 2): string {
  if (value === null || value === undefined || isNaN(value)) return '-';
  return value.toFixed(decimals);
}

function normalizePackagePlanRows(
  packagePlan?: Array<{ packageSpecG: number; packageCount: number }>
): Array<{ packageSpecG: number; packageCount: number }> {
  return (packagePlan || [])
    .map((row) => {
      const packageSpecG = Math.floor(Number(row?.packageSpecG));
      const packageCount = Math.floor(Number(row?.packageCount));
      if (!Number.isFinite(packageSpecG) || !Number.isFinite(packageCount) || packageSpecG <= 0 || packageCount <= 0) {
        return null;
      }
      return { packageSpecG, packageCount };
    })
    .filter((row): row is { packageSpecG: number; packageCount: number } => row !== null);
}

function hasPackagePlan(order: {
  packagePlan?: Array<{ packageSpecG: number; packageCount: number }>
}): boolean {
  return normalizePackagePlanRows(order.packagePlan).length > 0;
}

function formatPackagePlan(order: {
  packagePlan?: Array<{ packageSpecG: number; packageCount: number }>
  packageSpecG?: number
  packageCount?: number
}): string {
  const rows = normalizePackagePlanRows(order.packagePlan);
  if (rows.length > 0) {
    return rows
      .map((row) => `${row.packageSpecG}g×${row.packageCount}袋`)
      .join('，');
  }

  return `${order.packageSpecG || 0}g×${order.packageCount || 0}袋`;
}

function getOrderTotalNetWeight(order: {
  packagePlan?: Array<{ packageSpecG: number; packageCount: number }>
  packageSpecG?: number
  packageCount?: number
}): number {
  const rows = normalizePackagePlanRows(order.packagePlan);
  if (rows.length > 0) {
    return rows.reduce((sum, row) => sum + row.packageSpecG * row.packageCount, 0);
  }

  return Number(order.packageSpecG || 0) * Number(order.packageCount || 0);
}

function formatShortOrderId(orderId?: string): string {
  if (!orderId) return '-';
  if (orderId.length <= 12) return orderId;
  return `${orderId.slice(0, 8)}...${orderId.slice(-4)}`;
}

function formatAssociatedOrderIds(
  orderItems?: Array<{ orderId?: string; orderNo?: string }>,
): string {
  const orderLabels = new Map<string, string>();
  (orderItems || []).forEach((order) => {
    if (!order.orderId) return;
    orderLabels.set(
      order.orderId,
      order.orderNo || formatShortOrderId(order.orderId),
    );
  });

  if (orderLabels.size === 0) return '-';
  return Array.from(orderLabels.values()).join('、');
}

function formatIngredientDisplayName(item: any): string {
  return (
    item?.procurementSkuName ||
    item?.procurement_sku_name ||
    item?.properties?.procurement_sku_name ||
    item?.name ||
    '-'
  );
}

// 上传任务接口
interface UploadTask {
  id: number;
  file: string;
  status: 'uploading' | 'error';
  progress: number;
  error?: string;
}

// 任务ID + 生产日期（列表带过来，详情只查这一天）
const taskId = ref('');
const taskDate = ref('');
const pendingAction = ref('');

// 加载状态
const loading = ref(true);
const loadError = ref('');

// 任务详情
const taskDetail = ref<any>(null);

// 开始制作进行中
const starting = ref(false);

// 已上传的照片
const uploadedPhotos = ref<string[]>([]);

// 正在上传的照片任务
const uploadingPhotos = ref<UploadTask[]>([]);

// 完成操作进行中状态
const isCompleting = ref(false);

// 生产完成结果
const completionResultStatus = ref<ProductionResultStatus>('NORMAL');
const completionDeltaG = ref('');

// 顺手自用（完工页可选模块，默认收起）
const selfUseOpen = ref(false);
const selfUseAmounts = ref<Record<string, string>>({});
const extraSelfUseIds = ref<string[]>([]);
const selfUseCatalog = ref<QuickUseCatalogItem[]>([]);
const untrackedIngredientIds = ref<string[]>([]);
const selfUseCatalogLoading = ref(false);
const selfUseCatalogLoaded = ref(false);
const selfUsePickerOpen = ref(false);
const selfUsePickerKeyword = ref('');
const selfUsePickerType = ref<'ALL' | 'FOOD' | 'SUPPLEMENT' | 'PACKAGING'>('ALL');
const selfUseRequestId = ref('');
const selfUseRetryPending = ref(false);
const selfUseRetryError = ref('');
const retryingSelfUse = ref(false);
const recordedSelfUseItems = ref<InternalUseRecordItem[]>([]);

const selfUsePickerTypes: Array<{
  value: 'ALL' | 'FOOD' | 'SUPPLEMENT' | 'PACKAGING';
  label: string;
}> = [
  { value: 'ALL', label: '全部' },
  { value: 'FOOD', label: '食材' },
  { value: 'SUPPLEMENT', label: '补剂' },
  { value: 'PACKAGING', label: '包材' },
];

const catalogById = computed(() => {
  const map = new Map<string, QuickUseCatalogItem>();
  for (const item of selfUseCatalog.value) {
    map.set(item.ingredientId, item);
  }
  return map;
});

const untrackedIngredientIdSet = computed(
  () => new Set(untrackedIngredientIds.value),
);

// 本锅食材（只列本锅跟踪库存的 FOOD 类，过滤饮用水等无需入库原料，单位跟随库存原料单位）
const potSelfUseItems = computed(() => {
  const items = taskDetail.value?.recipeSnapshot?.items || [];
  const seen = new Set<string>();
  const result: Array<{
    ingredientId: string;
    name: string;
    unit: string;
    quickVals: number[];
  }> = [];

  for (const raw of items) {
    const id = String(raw.ingredient_id || raw.ingredientId || '').trim();
    if (!id || seen.has(id)) continue;
    if (untrackedIngredientIdSet.value.has(id)) continue;
    const rawType = String(raw.ingredient_type || raw.type || '').toUpperCase();
    if (rawType && rawType !== 'FOOD') continue;
    seen.add(id);
    const catalogItem = catalogById.value.get(id);
    const unit = catalogItem?.stockUnitLabel || 'g';
    result.push({
      ingredientId: id,
      name: catalogItem?.name || raw.standardIngredientName || raw.name || '未知食材',
      unit,
      quickVals: getQuickFillValues(unit, catalogItem?.baseUnit || 'G'),
    });
  }
  return result;
});

const extraSelfUseItems = computed(() =>
  extraSelfUseIds.value
    .map((id) => catalogById.value.get(id))
    .filter((item): item is QuickUseCatalogItem => Boolean(item))
    .map((item) => ({
      ingredientId: item.ingredientId,
      name: item.name,
      unit: item.stockUnitLabel,
      quickVals: getQuickFillValues(item.stockUnitLabel, item.baseUnit),
    })),
);

const selectedSelfUseEntries = computed(() => {
  const all = [...potSelfUseItems.value, ...extraSelfUseItems.value];
  const entries: Array<{ ingredientId: string; name: string; unit: string; quantity: number }> = [];
  for (const item of all) {
    const qty = Number(selfUseAmounts.value[item.ingredientId]);
    if (Number.isFinite(qty) && qty > 0) {
      entries.push({
        ingredientId: item.ingredientId,
        name: item.name,
        unit: item.unit,
        quantity: qty,
      });
    }
  }
  return entries;
});

const selectedSelfUseCount = computed(() => selectedSelfUseEntries.value.length);

const selfUsePickerCandidates = computed(() => {
  const existingIds = new Set([
    ...potSelfUseItems.value.map((i) => i.ingredientId),
    ...extraSelfUseIds.value,
  ]);
  const kw = selfUsePickerKeyword.value.trim().toLowerCase();
  return selfUseCatalog.value.filter((item) => {
    if (existingIds.has(item.ingredientId)) return false;
    if (selfUsePickerType.value !== 'ALL' && item.type !== selfUsePickerType.value) {
      return false;
    }
    if (kw) {
      const hay = `${item.name} ${item.brand || ''} ${item.productModel || ''}`.toLowerCase();
      return hay.includes(kw);
    }
    return true;
  });
});

const formatSelfUseStock = (value: number) => {
  const num = Number(value || 0);
  return Number.isInteger(num) ? String(num) : num.toFixed(1);
};

const ensureSelfUseCatalog = async () => {
  if (selfUseCatalogLoaded.value || selfUseCatalogLoading.value) return;
  selfUseCatalogLoading.value = true;
  try {
    const data = await getQuickUseCatalog();
    selfUseCatalog.value = data.items || [];
    untrackedIngredientIds.value = Array.isArray(data.untrackedIngredientIds)
      ? data.untrackedIngredientIds
      : [];
    selfUseCatalogLoaded.value = true;
  } catch (error) {
    console.error('[StaffProduction] Failed to load quick use catalog:', error);
  } finally {
    selfUseCatalogLoading.value = false;
  }
};

const toggleSelfUsePanel = () => {
  selfUseOpen.value = !selfUseOpen.value;
  if (selfUseOpen.value) {
    ensureSelfUseCatalog();
  }
};

const onSelfUseAmountInput = (ingredientId: string, event: any) => {
  const raw = String(event?.detail?.value ?? '').trim();
  selfUseAmounts.value = {
    ...selfUseAmounts.value,
    [ingredientId]: raw,
  };
};

// 快填 = 设为这个数（不累加）
const setSelfUseAmount = (ingredientId: string, val: number) => {
  selfUseAmounts.value = {
    ...selfUseAmounts.value,
    [ingredientId]: String(val),
  };
};

const openSelfUsePicker = async () => {
  selfUsePickerOpen.value = true;
  await ensureSelfUseCatalog();
};

const closeSelfUsePicker = () => {
  selfUsePickerOpen.value = false;
};

const pickExtraSelfUseItem = (item: QuickUseCatalogItem) => {
  if (!extraSelfUseIds.value.includes(item.ingredientId)) {
    extraSelfUseIds.value = [...extraSelfUseIds.value, item.ingredientId];
  }
  const presets = getQuickFillValues(item.stockUnitLabel, item.baseUnit);
  if (!selfUseAmounts.value[item.ingredientId]) {
    selfUseAmounts.value = {
      ...selfUseAmounts.value,
      [item.ingredientId]: String(presets[1] ?? presets[0] ?? ''),
    };
  }
  selfUsePickerOpen.value = false;
  selfUsePickerKeyword.value = '';
};

const removeExtraSelfUseItem = (ingredientId: string) => {
  extraSelfUseIds.value = extraSelfUseIds.value.filter((id) => id !== ingredientId);
  const next = { ...selfUseAmounts.value };
  delete next[ingredientId];
  selfUseAmounts.value = next;
};

const loadRecordedSelfUse = async () => {
  if (!taskId.value) return;
  try {
    recordedSelfUseItems.value = await getPackagingUnitInternalUse(taskId.value);
  } catch (error) {
    console.error('[StaffProduction] Failed to load unit internal use:', error);
  }
};

const submitPendingSelfUseBatch = async (): Promise<boolean> => {
  const entries = selectedSelfUseEntries.value;
  if (entries.length === 0) return true;
  if (!selfUseRequestId.value) {
    selfUseRequestId.value = generateInternalUseRequestId(`pot-${taskId.value}`);
  }
  await createInternalUseBatch({
    clientRequestId: selfUseRequestId.value,
    packagingUnitId: taskId.value,
    reason: '完工顺手自用',
    items: entries.map((entry) => ({
      ingredientId: entry.ingredientId,
      quantity: entry.quantity,
    })),
  });
  selfUseRetryPending.value = false;
  selfUseRetryError.value = '';
  selfUseAmounts.value = {};
  extraSelfUseIds.value = [];
  selfUseRequestId.value = '';
  await loadRecordedSelfUse();
  return true;
};

const retryPendingSelfUse = async () => {
  if (retryingSelfUse.value) return;
  retryingSelfUse.value = true;
  uni.showLoading({ title: '重试记账中...' });
  try {
    await submitPendingSelfUseBatch();
    uni.hideLoading();
    uni.showToast({ title: '顺手自用已补记成功', icon: 'success' });
  } catch (error: any) {
    uni.hideLoading();
    selfUseRetryError.value = error?.message || '重试失败，请检查网络后再次点击';
    uni.showToast({ title: selfUseRetryError.value, icon: 'none' });
  } finally {
    retryingSelfUse.value = false;
  }
};

// 计算属性：状态文本
const statusText = computed(() => {
  if (!taskDetail.value) return '';
  const statusMap: Record<string, string> = {
    'PENDING': '待制作',
    'IN_PROGRESS': '制作中',
    'COMPLETED': '已完成',
  };
  return statusMap[taskDetail.value.status] || taskDetail.value.status;
});

// 计算属性：解析原料列表
const parsedIngredients = computed(() => {
  if (!taskDetail.value?.recipeSnapshot?.items) return [];

  const recipeSnapshot = taskDetail.value.recipeSnapshot;
  const totalProductionG = taskDetail.value.totalProductionG;
  const productionLossRate = recipeSnapshot.production_loss_rate || 1.1; // 默认110%（10%损耗）

  // 计算理论原料总重（含损耗）= 成品重量 × 损耗率
  // 例如：260.63g × 1.07 = 278.87g（需要准备278.87g原料才能得到260.63g成品）
  const theoreticalWeight = totalProductionG * productionLossRate;

  // 后端已经算好的用量表优先（按克数推导，不受快照里过期配比影响）；
  // 老版本后端没有这个字段时，仍走下面的本地计算。
  const plannedUsage = (taskDetail.value as any)?.plannedIngredientsUsage as
    | Array<{
        ingredientId: string;
        requiredAmount: number;
        unit?: string;
        rawPrepHint?: string;
      }>
    | undefined;
  const plannedById = new Map(
    (plannedUsage || []).map((entry) => [entry.ingredientId, entry]),
  );

  return recipeSnapshot.items.map((item: any) => {
    let amount = 0;
    let unit = 'g';
    const planned = plannedById.get(item.ingredient_id || item.ingredientId);

    // 映射原料类型（食材/补剂/包装）
    const typeMap: Record<string, string> = {
      'FOOD': '食材',
      'SUPPLEMENT': '补剂',
      'PACKAGING': '包装',
    };
    const type = item.ingredient_type ? typeMap[item.ingredient_type] : '';

    // 部位 / 状态 / 预处理：优先用设计器里的原话（标点不改写），老数据退回拆词版本
    const preparationMethods = (
      item.preparation_method ||
      item.preparationMethod ||
      ''
    ).trim() || (item.preparation_methods && item.preparation_methods.length > 0
      ? item.preparation_methods.join('、')
      : '');

    // 用量：优先用后端算好的，其次本地算
    if (planned && Number.isFinite(planned.requiredAmount)) {
      amount = planned.requiredAmount;
      unit = planned.unit || 'g';
    } else if (item.ingredient_type === 'SUPPLEMENT') {
      const supplementAmount = calculateSupplementAmountForProduction(item, theoreticalWeight);
      amount = supplementAmount.amount;
      unit = supplementAmount.unit;
    } else {
      // 食材和包材：按配比计算
      amount = theoreticalWeight * (item.ratio / 100);
      unit = 'g';
    }

    const standardIngredientName = item.standardIngredientName || item.name || '';
    const procurementSkuName =
      item.procurementSkuName ||
      item.procurement_sku_name ||
      item.properties?.procurement_sku_name ||
      '';

    const isSupplement = item.ingredient_type === 'SUPPLEMENT';
    const physicalFormRaw = String(item.physicalForm || item.physical_form || '').trim().toUpperCase();
    const formMap: Record<string, string> = {
      CAPSULE: '胶囊',
      TABLET: '片剂',
      POWDER: '粉末',
      LIQUID: '液体',
    };
    const physicalFormLabel =
      formMap[physicalFormRaw] ||
      (unit === '粒' ? '胶囊' : unit === '片' ? '片剂' : unit === '滴' || unit.toLowerCase() === 'ml' ? '液体' : isSupplement ? '粉末' : '');
    const unitConcentration = String(item.unitConcentration || item.unit_concentration || '').trim();
    const brandText = String(item.procurementSkuBrand || item.procurement_sku_brand || item.brand || '').trim();
    const supplementMetaParts = isSupplement
      ? [brandText && brandText !== '无' ? brandText : '', unitConcentration, physicalFormLabel].filter(Boolean)
      : [];
    const autoSwitchedFromName = String(
      item.autoSwitchedFromName || item.auto_switched_from?.name || '',
    ).trim();

    return {
      id: item.ingredient_id,
      name: formatIngredientDisplayName(item),
      isSupplement,
      supplementMetaLine: supplementMetaParts.join(' · '),
      autoSwitchedFromName,
      standardIngredientName:
        procurementSkuName && standardIngredientName && procurementSkuName !== standardIngredientName
          ? standardIngredientName
          : '',
      amount: formatDecimal(amount),
      unit, // 单位
      type, // 原料类型
      method: preparationMethods, // 部位 / 状态 / 预处理
      rawPrepHint: planned?.rawPrepHint || '',
    };
  });
});

// 计算属性：原料总数（整数）
const totalIngredientCount = computed(() => {
  if (!parsedIngredients.value.length) return '0';
  return parsedIngredients.value.length.toString();
});

// 计算属性：食材类原料总重
const totalFoodIngredientWeight = computed(() => {
  if (!parsedIngredients.value.length) return '0.00';

  // 只计算 FOOD 类型的原料（使用 type 字段）
  const total = parsedIngredients.value
    .filter(ing => ing.type === '食材')
    .reduce((sum, ing) => {
      const amount = parseFloat(ing.amount);
      return sum + (isNaN(amount) ? 0 : amount);
    }, 0);

  return formatDecimal(total);
});

// 完工照片：至少 2 张才能提交；最多 5 张。
// 只有「上传成功」的照片才算数，失败和上传中的都不算，避免两张失败照片混过校验。
const MAX_PHOTO_COUNT = 5;
const MIN_PHOTO_COUNT = 2;

// 计算属性：是否有正在上传的照片
const isUploading = computed(() => {
  return uploadingPhotos.value.some((task) => task.status === 'uploading');
});

// 计算属性：是否还可以继续选照片（失败的照片不占名额）
const canUploadMore = computed(() => {
  const occupied =
    uploadedPhotos.value.length +
    uploadingPhotos.value.filter((task) => task.status === 'uploading').length;
  return occupied < MAX_PHOTO_COUNT;
});

const completionDeltaValue = computed(() => {
  const value = Number(completionDeltaG.value);
  return Number.isFinite(value) ? value : 0;
});

const completionInputLabel = computed(() => {
  return completionResultStatus.value === 'SURPLUS' ? '余量' : '缺口';
});

const completionInputPlaceholder = computed(() => {
  return completionResultStatus.value === 'SURPLUS'
    ? '请输入剩余成品重量'
    : '请输入不足成品重量';
});

const hasValidCompletionResult = computed(() => {
  if (completionResultStatus.value === 'NORMAL') {
    return true;
  }
  return completionDeltaValue.value > 0;
});

const sharedSiblingPhotos = computed<string[]>(() => {
  return Array.isArray(taskDetail.value?.sharedSiblingPhotos)
    ? taskDetail.value.sharedSiblingPhotos.filter(Boolean)
    : [];
});

const photosSatisfiedBySibling = computed<boolean>(() => {
  return Boolean(taskDetail.value?.photosSatisfiedBySibling);
});

const sharedPhotoSourceLabel = computed<string>(() => {
  const pots = Array.isArray(taskDetail.value?.sharedPhotoSourcePotNumbers)
    ? taskDetail.value.sharedPhotoSourcePotNumbers
    : [];
  if (pots.length === 0) return '同单其它锅次';
  return `同单第 ${pots.join('、')} 锅`;
});

const actualBagsInput = ref('40');

const isTastingPackTask = computed<boolean>(() =>
  Boolean(taskDetail.value?.isTastingPackTask || taskDetail.value?.batchSource === 'STOCK'),
);

const isSelfUseOnlyTask = computed<boolean>(() =>
  Boolean(taskDetail.value?.isSelfUseOnlyTask),
);

const requiresPrepPhotos = computed<boolean>(
  () =>
    taskDetail.value?.requiresPrepPhotos !== false &&
    !isTastingPackTask.value &&
    !isSelfUseOnlyTask.value,
);

const stockPortionPlan = computed<{ packageSpecG: number; packageCount: number } | null>(() => {
  if (!isTastingPackTask.value) return null;
  const raw = taskDetail.value?.stockPortionPlan as any;
  if (raw) {
    const packageSpecG = Number(raw.packageSpecG || raw.bagWeightG || 100);
    const packageCount = Number(
      raw.packageCount ||
        raw.bagCount ||
        Math.max(1, Math.round(Number(taskDetail.value?.totalProductionG || 4000) / packageSpecG)),
    );
    return { packageSpecG, packageCount };
  }
  const packageSpecG = 100;
  const packageCount = Math.max(
    1,
    Math.round(Number(taskDetail.value?.totalProductionG || 4000) / packageSpecG),
  );
  return { packageSpecG, packageCount };
});

const parsedActualBags = computed<number>(() => {
  const n = Math.floor(Number(actualBagsInput.value));
  if (Number.isFinite(n) && n > 0) return n;
  return stockPortionPlan.value?.packageCount || 40;
});

const hasRequiredPhotos = computed<boolean>(() => {
  if (!requiresPrepPhotos.value) return true;
  return (
    photosSatisfiedBySibling.value ||
    uploadedPhotos.value.length >= MIN_PHOTO_COUNT
  );
});

const canSubmitCompletion = computed(() => {
  return (
    hasRequiredPhotos.value &&
    !isUploading.value &&
    hasValidCompletionResult.value &&
    !isCompleting.value
  );
});

const completeHint = computed(() => {
  if (!taskDetail.value || taskDetail.value.status !== 'IN_PROGRESS') return '';
  if (isUploading.value) return '照片上传中，请稍候';
  if (!hasRequiredPhotos.value) {
    return `还需上传 ${MIN_PHOTO_COUNT - uploadedPhotos.value.length} 张备料照片`;
  }
  if (!hasValidCompletionResult.value) {
    return `请填写${completionInputLabel.value}克数`;
  }
  return '';
});

const completeButtonText = computed(() => {
  if (isCompleting.value) return '提交中...';
  if (isUploading.value) return '照片上传中，请稍候';
  if (!hasRequiredPhotos.value) {
    return `请至少上传2张照片（已上传${uploadedPhotos.value.length}张）`;
  }
  if (!hasValidCompletionResult.value) return `请输入${completionInputLabel.value}克数`;
  return '完成制作任务';
});

const resultStatusText = computed(() => {
  if (!taskDetail.value) return '';
  const statusMap: Record<string, string> = {
    NORMAL: '正常完成',
    SURPLUS: '有余量',
    SHORTAGE: '有缺口',
  };
  return statusMap[taskDetail.value.resultStatus || 'NORMAL'] || '正常完成';
});

const resultDeltaText = computed(() => {
  if (!taskDetail.value) return '';
  if (taskDetail.value.resultStatus === 'SURPLUS') {
    return `余量 ${formatDecimal(Number(taskDetail.value.surplusG || 0))}g`;
  }
  if (taskDetail.value.resultStatus === 'SHORTAGE') {
    return `缺口 ${formatDecimal(Number(taskDetail.value.shortageG || 0))}g`;
  }
  return '';
});

const resultStatusClass = computed(() => {
  const status = taskDetail.value?.resultStatus || 'NORMAL';
  return `result-${String(status).toLowerCase()}`;
});

const isShowingSharedResultPhotos = computed(() => {
  const explicitPhotos = taskDetail.value?.resultPhotoUrls || [];
  const ownPhotos = taskDetail.value?.photosRaw || [];
  return (
    explicitPhotos.length === 0 &&
    ownPhotos.length === 0 &&
    sharedSiblingPhotos.value.length > 0
  );
});

const resultPhotos = computed(() => {
  const explicitPhotos = taskDetail.value?.resultPhotoUrls || [];
  if (explicitPhotos.length > 0) return explicitPhotos;
  const ownPhotos = taskDetail.value?.photosRaw || [];
  if (ownPhotos.length > 0) return ownPhotos;
  return sharedSiblingPhotos.value;
});

// 获取类型对应的CSS类名
const getTypeClass = (type: string) => {
  const typeMap: Record<string, string> = {
    '食材': 'type-food',
    '补剂': 'type-supplement',
    '包装': 'type-packaging',
  };
  return typeMap[type] || '';
};

// 页面加载
onMounted(async () => {
  const pages = getCurrentPages();
  const currentPage = pages[pages.length - 1];
  const options = currentPage.options as any;
  taskId.value = options.id;
  taskDate.value = options.date || '';
  pendingAction.value = options.action || '';

  if (taskId.value) {
    await loadTaskDetail();
    if (pendingAction.value === 'print' && taskDetail.value?.status === 'COMPLETED') {
      printLabel();
    }
  } else {
    loading.value = false;
    loadError.value = '缺少任务ID';
    uni.showToast({
      title: '缺少任务ID',
      icon: 'none',
    });
  }
});

// 加载任务详情
async function loadTaskDetail(options?: { preserveOnError?: boolean }) {
  const preserveOnError = Boolean(options?.preserveOnError && taskDetail.value);
  if (!preserveOnError) {
    loading.value = true;
    loadError.value = '';
  }
  try {
    const res = await getPackagingUnits({
      status: undefined,
      page: 1,
      pageSize: 100,
      ...(taskDate.value
        ? { targetDate: taskDate.value, includeUnfinishedCarryover: true }
        : {}),
    });

    const task = res.data.list.find((t: any) => t.id === taskId.value);
    if (!task) {
      if (!preserveOnError) {
        taskDetail.value = null;
        loadError.value = '任务不存在或已被删除';
      }
      return;
    }

    taskDetail.value = task;
    uploadedPhotos.value = task.photosRaw || [];
    if (task.isTastingPackTask || task.batchSource === 'STOCK') {
      const rawPlan = task.stockPortionPlan as any;
      const specG = Number(rawPlan?.packageSpecG || rawPlan?.bagWeightG || 100);
      const planned =
        Number(rawPlan?.packageCount || rawPlan?.bagCount || 0) ||
        Math.max(1, Math.round(Number(task.totalProductionG || 4000) / specG));
      actualBagsInput.value = String(planned);
    }
    if (task.status === 'IN_PROGRESS') {
      void ensureSelfUseCatalog();
    } else if (task.status === 'COMPLETED') {
      await loadRecordedSelfUse();
    }
  } catch (error: any) {
    console.error('Failed to load task detail:', error);
    if (!preserveOnError) {
      taskDetail.value = null;
      loadError.value = error.message || '加载失败，请重试';
    }
  } finally {
    if (!preserveOnError) {
      loading.value = false;
    }
  }
}

// 待制作任务在详情页直接开始制作
const startProduction = () => {
  if (!taskDetail.value || starting.value) return;

  uni.showModal({
    title: '开始制作',
    content: `确认开始制作 ${taskDetail.value.recipeName}？`,
    success: async (res) => {
      if (!res.confirm) return;

      starting.value = true;
      uni.showLoading({ title: '开始中...' });
      try {
        const result = await startProductionTask(taskId.value);
        // 先关 loading 再提示，否则提示会被 hideLoading 立刻吞掉。
        uni.hideLoading();
        if (result.code === 0) {
          // 就地切状态，避免再走「最近 100 条」回查把老任务查丢。
          taskDetail.value.status = 'IN_PROGRESS';
          void ensureSelfUseCatalog();
          uni.showToast({ title: '已开始制作', icon: 'success' });
        } else {
          uni.showToast({ title: result.message || '操作失败', icon: 'none' });
        }
      } catch (error: any) {
        uni.hideLoading();
        console.error('Start production failed:', error);
        uni.showToast({ title: error.message || '开始制作失败', icon: 'none' });
      } finally {
        starting.value = false;
      }
    },
  });
};

// 返回
const goBack = () => {
  uni.navigateBack();
};

// 选择照片（立即上传模式）
const choosePhoto = async () => {
  // 检查是否有正在上传的照片
  if (isUploading.value) {
    uni.showToast({
      title: '照片上传中，请稍候',
      icon: 'none',
    });
    return;
  }

  // 检查是否已达到 5 张照片上限
  if (!canUploadMore.value) {
    uni.showToast({
      title: '最多上传5张照片',
      icon: 'none',
    });
    return;
  }

  try {
    // 计算还可以选择多少张照片（失败的照片不占名额）
    const occupied =
      uploadedPhotos.value.length +
      uploadingPhotos.value.filter((task) => task.status === 'uploading').length;
    const maxCount = MAX_PHOTO_COUNT - occupied;

    // 选择照片
    const res = await uni.chooseMedia({
      count: maxCount,
      mediaType: ['image'],
      sizeType: ['compressed'], // 自动压缩
      sourceType: ['album', 'camera'], // 相册和相机
    });

    // 处理用户取消选择的情况
    if (!res.tempFiles || res.tempFiles.length === 0) {
      return;
    }

    // 逐个处理照片：压缩并立即上传
    for (let i = 0; i < res.tempFiles.length; i++) {
      const tempFile = res.tempFiles[i];

      try {
        // 压缩照片
        const compressRes = await uni.compressImage({
          src: tempFile.tempFilePath,
          quality: 80, // 压缩质量
          compressedWidth: 1280, // 最大宽度
        });

        // 创建上传任务对象
        const taskId = Date.now() + i;
        const uploadTask: UploadTask = {
          id: taskId,
          file: compressRes.tempFilePath,
          status: 'uploading',
          progress: 0,
        };

        // 添加到上传中列表
        uploadingPhotos.value.push(uploadTask);

        // 立即开始上传
        await uploadSinglePhoto(uploadTask);
      } catch (error: any) {
        console.error('[ChoosePhoto] Process photo failed:', error);
        uni.showToast({
          title: error.message || '处理照片失败',
          icon: 'none',
        });
      }
    }
  } catch (error: any) {
    // 处理用户取消选择和其他错误
    if (error.errMsg && !error.errMsg.includes('cancel')) {
      console.error('[ChoosePhoto] Choose photo failed:', error);
      uni.showToast({
        title: error.message || '选择照片失败',
        icon: 'none',
      });
    }
  }
};

// 上传单张照片
const uploadSinglePhoto = async (task: UploadTask) => {
  try {
    const token = uni.getStorageSync('token');
    const baseUrl = getBaseUrl();

    const uploadRes = await uni.uploadFile({
      url: `${baseUrl}/staff/production/packaging-units/${taskId.value}/photos`,
      filePath: task.file,
      name: 'files',
      header: {
        'Authorization': `Bearer ${token}`,
      },
    });

    // 解析响应
    if (uploadRes.statusCode === 200 || uploadRes.statusCode === 201) {
      const response = JSON.parse(uploadRes.data);
      if (response.code === 0) {
        // 上传成功，从上传中列表移除
        const taskIndex = uploadingPhotos.value.findIndex(t => t.id === task.id);
        if (taskIndex !== -1) {
          uploadingPhotos.value.splice(taskIndex, 1);
        }

        // 更新已上传列表（使用后端返回的完整照片列表）
        uploadedPhotos.value = response.data.photosRaw || [];

        console.log('[UploadSinglePhoto] Updated photos:', uploadedPhotos.value);

        uni.showToast({
          title: '上传成功',
          icon: 'success',
          duration: 1500,
        });
      } else {
        throw new Error(response.message || '上传失败');
      }
    } else {
      // 4xx 时后端会写清原因（比如张数已到上限），别只给员工看一个 500。
      throw new Error(
        resolveUploadErrorMessage(uploadRes.statusCode, uploadRes.data)
      );
    }
  } catch (error: any) {
    console.error('[UploadSinglePhoto] Upload failed:', error);

    // 详细错误信息（用于调试）
    const detailedError = {
      message: error.message || '未知错误',
      errMsg: error.errMsg,
      statusCode: error.statusCode,
      data: error.data,
    };
    console.error('[UploadSinglePhoto] Detailed error:', JSON.stringify(detailedError, null, 2));

    // 更新任务状态为错误
    const taskIndex = uploadingPhotos.value.findIndex(t => t.id === task.id);
    if (taskIndex !== -1) {
      uploadingPhotos.value[taskIndex].status = 'error';
      // 显示更详细的错误信息
      const errorMsg = error.message || error.errMsg || '上传失败';
      uploadingPhotos.value[taskIndex].error = errorMsg;
    }

    // 显示详细错误提示（至少显示3秒）
    uni.showToast({
      title: error.message || error.errMsg || '上传失败，请重试',
      icon: 'none',
      duration: 3000,
    });
  }
};

// 预览照片
const previewPhoto = (url: string) => {
  uni.previewImage({
    urls: [url],
  });
};

// 删除照片
const deletePhoto = async (index: number) => {
  uni.showModal({
    title: '确认删除',
    content: '确认删除这张照片？',
    success: async (res) => {
      if (res.confirm) {
        try {
          const photoUrl = uploadedPhotos.value[index];

          // 调用后端API删除照片（同时删除数据库和COS存储桶中的文件）
          await deleteProductionPhoto(taskId.value, photoUrl);

          // 从本地状态中移除
          uploadedPhotos.value.splice(index, 1);

          uni.showToast({
            title: '删除成功',
            icon: 'success',
          });
        } catch (error: any) {
          console.error('[DeletePhoto] Delete failed:', error);
          uni.showToast({
            title: error.message || '删除失败',
            icon: 'none',
          });
        }
      }
    },
  });
};

// 重试上传失败的照片
const retryUpload = async (task: UploadTask) => {
  // 先确认还有空位：已上传 + 正在上传不能超过 5 张
  const occupied =
    uploadedPhotos.value.length +
    uploadingPhotos.value.filter((item) => item.status === 'uploading').length;
  if (occupied >= MAX_PHOTO_COUNT) {
    uni.showToast({
      title: '已满5张，请先删除一张再重试',
      icon: 'none',
    });
    return;
  }

  // 重置任务状态为上传中
  const taskIndex = uploadingPhotos.value.findIndex(t => t.id === task.id);
  if (taskIndex !== -1) {
    uploadingPhotos.value[taskIndex].status = 'uploading';
    uploadingPhotos.value[taskIndex].error = undefined;
  }

  // 重新上传
  await uploadSinglePhoto(task);
};

const selectCompletionResult = (status: ProductionResultStatus) => {
  completionResultStatus.value = status;
  if (status === 'NORMAL') {
    completionDeltaG.value = '';
  }
};

const buildCompletionPayload = (): CompleteProductionTaskPayload => {
  const payload: CompleteProductionTaskPayload = {
    resultStatus: completionResultStatus.value,
    resultPhotoUrls: requiresPrepPhotos.value ? uploadedPhotos.value : [],
  };

  if (isTastingPackTask.value) {
    payload.actualBags = parsedActualBags.value;
  }

  if (completionResultStatus.value === 'SURPLUS') {
    payload.surplusG = completionDeltaValue.value;
  }
  if (completionResultStatus.value === 'SHORTAGE') {
    payload.shortageG = completionDeltaValue.value;
  }

  return payload;
};

const completionConfirmText = computed(() => {
  const baseText =
    completionResultStatus.value === 'NORMAL'
      ? '确认完成制作任务？'
      : `确认记录${completionInputLabel.value}${completionDeltaValue.value}g，并完成制作任务？`;
  if (selectedSelfUseEntries.value.length === 0) {
    return baseText;
  }
  const summary = selectedSelfUseEntries.value
    .map((item) => `${item.name} -${item.quantity}${item.unit}`)
    .join('、');
  return `${baseText}\n同时记录顺手自用：${summary}（免审批、不计入顾客成本）`;
});

// 完成制作（先完成制作，成功后再记顺手自用；若领用失败保留已填数字可重试且幂等）
const completeTask = async () => {
  if (!canSubmitCompletion.value) {
    uni.showToast({
      title: completeButtonText.value,
      icon: 'none',
    });
    return;
  }

  uni.showModal({
    title: '确认完成',
    content: completionConfirmText.value,
    success: async (res) => {
      if (!res.confirm) return;

      isCompleting.value = true;
      uni.showLoading({ title: '提交中...' });

      try {
        const completeResult = await completeProductionTask(
          taskId.value,
          buildCompletionPayload()
        );
        // 立刻切到本地已完成状态：即便随后顺手自用或刷新因断网失败，重试卡片也能稳定留在屏幕上
        if (taskDetail.value) {
          taskDetail.value.status = 'COMPLETED';
        }

        let selfUseFailedMsg = '';
        if (selectedSelfUseEntries.value.length > 0) {
          try {
            await submitPendingSelfUseBatch();
          } catch (selfUseErr: any) {
            selfUseFailedMsg =
              selfUseErr?.message || '网络波动，请点击页面上的「重试提交顺手自用」';
            selfUseRetryPending.value = true;
            selfUseRetryError.value = selfUseFailedMsg;
          }
        }

        uni.hideLoading();

        if (selfUseFailedMsg) {
          uni.showModal({
            title: '完工成功，顺手自用待重试',
            content: `本锅已完成制作，但顺手自用暂未记上（${selfUseFailedMsg}）。已保留您填的数字，点击下方按钮重试即可，不会重复扣账。`,
            showCancel: false,
          });
        } else if (completeResult.deduction?.status === 'FAILED') {
          uni.showModal({
            title: '完工成功，但扣料失败',
            content: `${completeResult.deduction.message || '未知原因'}。请在后台「未扣料」里补扣。`,
            showCancel: false,
          });
        } else {
          uni.showToast({
            title:
              recordedSelfUseItems.value.length > 0
                ? '已完工并记入内部领用'
                : '已完成制作',
            icon: 'success',
          });
        }

        // 完成后留在详情页：结果、照片和打印入口都在这里，不自动跳走；断网时保留当前页，不遮挡重试按钮
        await loadTaskDetail({ preserveOnError: true });
      } catch (error: any) {
        uni.hideLoading();
        console.error('Complete task failed:', error);
        uni.showToast({
          title: error.message || '操作失败',
          icon: 'none',
        });
      } finally {
        isCompleting.value = false;
      }
    },
  });
};

// 打印任务
const printTask = () => {
  if (!taskDetail.value) {
    uni.showToast({
      title: '数据加载中',
      icon: 'none',
    });
    return;
  }

  // 准备打印数据
  const printData = {
    recipeName: taskDetail.value.recipeName,
    recipeVersion: taskDetail.value.recipeVersion,
    currentPotNumber: taskDetail.value.currentPotNumber,
    totalPots: taskDetail.value.totalPots,
    status: taskDetail.value.status,
    totalProductionG: taskDetail.value.totalProductionG,
    createdAt: taskDetail.value.createdAt,
    completedAt: taskDetail.value.completedAt,
    orderItems: taskDetail.value.orderItems || [],
    isTastingPackTask: Boolean((taskDetail.value as any).isTastingPackTask),
    stockPortionPlan: (taskDetail.value as any).stockPortionPlan ?? null,
    recipeSnapshot: taskDetail.value.recipeSnapshot,
    // 后端算好的用量表一起带去打印页，保证屏幕与纸质单据同源
    plannedIngredientsUsage: (taskDetail.value as any)
      .plannedIngredientsUsage,
    createdBy: taskDetail.value.createdBy || '厨房管理员',
  };

  // 将数据编码后传递到打印页面
  const encodedData = encodeURIComponent(JSON.stringify(printData));

  // 跳转到原生打印页面
  uni.navigateTo({
    url: `/pages/staff-production/print-task?taskData=${encodedData}`,
  });
};

const switchingSupplements = ref(false);
const canSwitchSupplements = computed(() => {
  const st = taskDetail.value?.status;
  return st === 'PENDING' || st === 'IN_PROGRESS';
});

async function handleRefreshSupplements() {
  if (!taskDetail.value?.id || switchingSupplements.value) return;
  switchingSupplements.value = true;
  try {
    const res = await switchUnitSupplements(taskDetail.value.id, {});
    if (res.code === 0) {
      uni.showToast({
        title: res.data?.switchedCount ? res.data.message : '补剂均可用，无需切换',
        icon: 'none',
      });
      await loadTaskDetail();
    } else {
      uni.showModal({
        title: '无法切换补剂',
        content: res.message || '请检查同组替代库存',
        showCancel: false,
      });
    }
  } catch (err: any) {
    uni.showModal({
      title: '切换失败',
      content: err?.message || '请稍后重试',
      showCancel: false,
    });
  } finally {
    switchingSupplements.value = false;
  }
}

function handleSwitchSingleSupplement(ingredient: { id: string; name: string }) {
  if (!taskDetail.value?.id || !ingredient?.id || switchingSupplements.value) return;
  uni.showModal({
    title: '切换同组新款补剂',
    content: `确认「${ingredient.name}」现场尾货不足/已空瓶？系统将把本锅自动换算切换为同等价组下一顺位新款，并清零该老款剩余账面尾差。`,
    confirmText: '确认切换',
    success: async (modalRes) => {
      if (!modalRes.confirm || !taskDetail.value?.id) return;
      switchingSupplements.value = true;
      try {
        const res = await switchUnitSupplements(taskDetail.value.id, {
          excludeIngredientIds: [ingredient.id],
          markDepleted: true,
        });
        if (res.code === 0) {
          uni.showToast({
            title: res.data?.message || '已切换新款',
            icon: 'success',
          });
          await loadTaskDetail();
        } else {
          uni.showModal({
            title: '无法切换',
            content: res.message || '同等价组内没有足够库存的替代新款',
            showCancel: false,
          });
        }
      } catch (err: any) {
        uni.showModal({
          title: '切换失败',
          content: err?.message || '请稍后重试',
          showCancel: false,
        });
      } finally {
        switchingSupplements.value = false;
      }
    },
  });
}

// 打印标签
function printLabel() {
  if (!taskDetail.value) {
    uni.showToast({
      title: '数据加载中',
      icon: 'none',
    });
    return;
  }

  // 准备打印数据
  const printData = {
    recipeName: taskDetail.value.recipeName,
    totalProductionG: taskDetail.value.totalProductionG,
    productionDate: taskDetail.value.productionDate,
    createdAt: taskDetail.value.createdAt,
    orderItems: taskDetail.value.orderItems || [],
    recipeSnapshot: taskDetail.value.recipeSnapshot,
    batchSource: taskDetail.value.batchSource,
    isTastingPackTask: isTastingPackTask.value,
    stockPortionPlan: stockPortionPlan.value,
    actualBags: isTastingPackTask.value ? parsedActualBags.value : undefined,
    tastingShelfLifeMonths: isTastingPackTask.value
      ? taskDetail.value.tastingShelfLifeMonths
      : undefined,
  };

  // 将数据编码后传递到标签打印页面
  const encodedData = encodeURIComponent(JSON.stringify(printData));

  uni.navigateTo({
    url: `/pages/staff-production/print-label?taskData=${encodedData}`,
  });
}
</script>

<style scoped lang="scss">
.detail-page {
  min-height: 100vh;
  background-color: #fbfcf7;
  padding-bottom: calc(200rpx + env(safe-area-inset-bottom));
}

.detail-content {
  padding-bottom: 40rpx;
}

.loading-state,
.error-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: 200rpx 0;
  font-size: 28rpx;
  color: #6b6653;

  .error-icon {
    font-size: 100rpx;
    margin-bottom: 24rpx;
  }

  .error-actions {
    display: flex;
    gap: 16rpx;
    margin-top: 40rpx;
  }

  .retry-btn,
  .back-btn {
    min-height: 88rpx;
    padding: 20rpx 40rpx;
    border: none;
    border-radius: 8rpx;
    font-size: 28rpx;
  }

  .retry-btn {
    background-color: #1e3a2f;
    color: #f3eddd;
  }

  .back-btn {
    background-color: #eef2e4;
    color: #1e3a2f;
  }
}

.task-title-section {
  background-color: #fff;
  padding: 32rpx;
  margin-bottom: 24rpx;
  display: flex;
  flex-direction: column;
  gap: 16rpx;

  .recipe-name {
    font-size: 36rpx;
    font-weight: bold;
    color: #26261f;
  }

  .pot-info {
    font-size: 28rpx;
    color: #1e3a2f;
    font-weight: bold;
  }

  .status-badge {
    display: inline-block;
    padding: 8rpx 24rpx;
    border-radius: 8rpx;
    font-size: 24rpx;
    font-weight: bold;

    &.pending {
      background-color: #f6efe0;
      color: #7a5c28;
    }

    &.in_progress {
      background-color: #eef2e4;
      color: #7a5c28;
    }

    &.completed {
      background-color: #eef2e4;
      color: #1e3a2f;
    }
  }
}

.section {
  background-color: #fff;
  margin: 0 32rpx 24rpx;
  padding: 24rpx;
  border-radius: 20rpx;
  box-shadow: 0 6rpx 18rpx rgba(30, 46, 36, 0.05);
}

.section-title {
  font-size: 32rpx;
  font-weight: bold;
  color: #26261f;
  margin-bottom: 24rpx;
  display: flex;
  justify-content: space-between;
  align-items: center;

  .photo-count {
    font-size: 24rpx;
    color: #1e3a2f;
    font-weight: normal;
  }
}

.info-row {
  display: flex;
  margin-bottom: 16rpx;

  &:last-child {
    margin-bottom: 0;
  }

  .label {
    font-size: 26rpx;
    color: #26261f;
    min-width: 180rpx;
  }

  .value {
    font-size: 26rpx;
    color: #26261f;
    flex: 1;
    min-width: 0;
    word-break: break-word;
  }

  .remark-text {
    word-break: break-all;
  }

}

.customer-note {
  margin-bottom: 16rpx;
  padding: 14rpx 18rpx;
  background-color: #fdf6ec;
  border-left: 6rpx solid #e6a23c;
  border-radius: 8rpx;

  &.is-allergy {
    background-color: #fdecea;
    border-left-color: #b4453a;
  }

  .customer-note-label {
    display: block;
    margin-bottom: 6rpx;
    font-size: 24rpx;
    font-weight: 600;
    color: #7a5c28;
  }

  &.is-allergy .customer-note-label {
    color: #b4453a;
  }

  .customer-note-text {
    display: block;
    font-size: 26rpx;
    line-height: 1.6;
    color: #26261f;
    word-break: break-all;
  }
}

.order-item {
  padding: 16rpx;
  background-color: #f7f8f2;
  border-radius: 8rpx;
  margin-bottom: 12rpx;

  &:last-child {
    margin-bottom: 0;
  }

  .order-header {
    margin-bottom: 12rpx;
    padding-bottom: 8rpx;
    border-bottom: 1rpx solid #e5e8d4;

    .order-id {
      font-size: 24rpx;
      color: #6b6653;
    }

    .sous-vide-tag {
      margin-left: 14rpx;
      padding: 2rpx 12rpx;
      border: 2rpx solid #1e3a2f;
      border-radius: 6rpx;
      font-size: 24rpx;
      font-weight: 700;
      color: #1e3a2f;
    }
  }

  .order-info {
    .info-row {
      margin-bottom: 8rpx;

      &:last-child {
        margin-bottom: 0;
      }
    }
  }
}

.total-weight {
  margin-top: 16rpx;
  padding-top: 16rpx;
  border-top: 1rpx dashed #e5e8d4;
  font-size: 26rpx;
  color: #1e3a2f;
  font-weight: bold;
  text-align: right;
}

.ingredients-list {
  margin-bottom: 16rpx;
}

.result-panel {
  border: 2rpx solid #e5e8d4;
  border-radius: 8rpx;
  padding: 20rpx;
  background-color: #f7f8f2;
  margin-bottom: 20rpx;

  &.result-normal {
    border-color: #e5e8d4;
    background-color: #eef2e4;
  }

  &.result-surplus {
    border-color: #e5e8d4;
    background-color: #eef2e4;

    .result-delta {
      color: #1e3a2f;
    }
  }

  &.result-shortage {
    border-color: #e5e8d4;
    background-color: #f8e8e2;

    .result-delta {
      color: #b4453a;
    }
  }
}

.result-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16rpx;
  margin-bottom: 16rpx;
}

.result-title {
  font-size: 30rpx;
  font-weight: 700;
  color: #26261f;
}

.result-delta {
  font-size: 28rpx;
  font-weight: 700;
  white-space: nowrap;
}

.result-photo-title {
  font-size: 26rpx;
  font-weight: 600;
  color: #26261f;
  margin-bottom: 12rpx;
}

.section-title-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12rpx;
  margin-bottom: 16rpx;

  .section-title {
    margin-bottom: 0;
  }
}

.refresh-supp-btn {
  margin: 0;
  padding: 6rpx 18rpx;
  line-height: 1.4;
  font-size: 24rpx;
  color: #1e3a2f;
  background-color: #eef4ec;
  border: 1rpx solid #1e3a2f;
  border-radius: 10rpx;
}

.ingredient-item {
  display: flex;
  align-items: center;
  gap: 6rpx;
  padding: 14rpx 0;
  border-bottom: 1rpx solid #eef1e2;

  &:last-child {
    border-bottom: none;
  }

  .ingredient-type {
    font-size: 24rpx;
    color: #1e3a2f;
    font-weight: bold;
    flex-shrink: 0;

    &.type-food {
      color: #1e3a2f;  // 绿色
    }

    &.type-supplement {
      color: #7a5c28;  // 橙色
    }

    &.type-packaging {
      color: #7a5c28;  // 蓝色
    }
  }

  .ingredient-main {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 4rpx;
  }

  .ingredient-name {
    font-size: 28rpx;
    color: #26261f;
    font-weight: 500;
    word-break: break-all;
  }

  .ingredient-standard-name {
    font-size: 24rpx;
    color: #6b6653;
    word-break: break-all;
  }

  .ingredient-supp-meta {
    margin-top: 4rpx;
    font-size: 24rpx;
    color: #1e3a2f;
    font-weight: 500;
  }

  .ingredient-switched-tag {
    margin-top: 4rpx;
    font-size: 24rpx;
    color: #8c5a18;
    background-color: #fdf5e6;
    padding: 2rpx 10rpx;
    border-radius: 6rpx;
    align-self: flex-start;
  }

  .switch-supp-link {
    flex-shrink: 0;
    margin-left: 8rpx;
    padding: 6rpx 14rpx;
    font-size: 24rpx;
    color: #1e3a2f;
    border: 1rpx solid #1e3a2f;
    border-radius: 8rpx;
  }

  .ingredient-prep-hint {
    align-self: flex-start;
    margin-top: 4rpx;
    padding: 4rpx 12rpx;
    border-radius: 8rpx;
    background-color: #fff7ed;
    border: 1rpx solid #fdba74;
    font-size: 24rpx;
    font-weight: 600;
    color: #9a3412;
    line-height: 1.4;
  }

  .ingredient-method {
    font-size: 24rpx;
    color: #6b6653;
    flex-shrink: 0;
    margin-left: auto;
  }
}

.ingredients-note {
  font-size: 24rpx;
  color: #6b6653;
  margin-bottom: 12rpx;
}

.ingredients-summary {
  padding-top: 12rpx;
  border-top: 1rpx solid #e5e8d4;
  font-size: 24rpx;
  color: #1e3a2f;
  font-weight: bold;
}

.photos-preview {
  display: flex;
  flex-wrap: wrap;
  gap: 16rpx;
  margin-bottom: 16rpx;
}

.photo-item {
  position: relative;
  width: 200rpx;
  height: 200rpx;
}

.photo-image {
  width: 100%;
  height: 100%;
  border-radius: 8rpx;

  &.uploading-placeholder {
    opacity: 0.6;
  }

  &.error-placeholder {
    opacity: 0.5;
    filter: grayscale(100%);
  }
}

.photo-uploading {
  .uploading-overlay {
    position: absolute;
    top: 0;
    left: 0;
    right: 0;
    bottom: 0;
    background-color: rgba(0, 0, 0, 0.5);
    border-radius: 8rpx;
    display: flex;
    align-items: center;
    justify-content: center;

    .uploading-text {
      color: #f3eddd;
      font-size: 24rpx;
    }
  }
}

.error-overlay {
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  bottom: 0;
  background-color: #b4453a;
  border-radius: 8rpx;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 12rpx;

  .error-text {
    color: #f3eddd;
    font-size: 24rpx;
    text-align: center;
    padding: 0 8rpx;
  }

  .retry-btn {
    padding: 8rpx 24rpx;
    background-color: #fbfcf7;
    border-radius: 8rpx;

    text {
      color: #b4453a;
      font-size: 24rpx;
      font-weight: bold;
    }
  }
}

.photo-delete {
  position: absolute;
  top: -8rpx;
  right: -8rpx;
  width: 48rpx;
  height: 48rpx;
  background-color: #b4453a;
  border-radius: 50%;
  display: flex;
  align-items: center;
  justify-content: center;
  color: #f3eddd;
  font-size: 32rpx;
  box-shadow: 0 2rpx 8rpx rgba(30, 46, 36, 0.2);
}

.photo-upload {
  width: 200rpx;
  height: 200rpx;
  border: 2rpx dashed #e5e8d4;
  border-radius: 8rpx;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  background-color: #f7f8f2;

  .upload-icon {
    font-size: 60rpx;
    color: #6b6653;
    margin-bottom: 8rpx;
  }

  .upload-text {
    font-size: 24rpx;
    color: #6b6653;
  }
}

.photos-hint {
  font-size: 24rpx;
  color: #6b6653;
  text-align: center;
  margin-top: 8rpx;
}

.shared-photos-card {
  margin-bottom: 16rpx;
  padding: 20rpx;
  border-radius: 12rpx;
  background-color: #f3f6ec;
  border: 1rpx solid #d4dec2;
}

.shared-photos-banner {
  display: block;
  font-size: 26rpx;
  line-height: 1.5;
  color: #1e3a2f;
  font-weight: 500;
  margin-bottom: 16rpx;
}

.shared-photos-grid {
  margin-bottom: 0;
}

.photo-shared-tag {
  position: absolute;
  left: 8rpx;
  bottom: 8rpx;
  padding: 4rpx 12rpx;
  border-radius: 6rpx;
  background-color: rgba(30, 58, 47, 0.82);

  text {
    color: #f3eddd;
    font-size: 24rpx;
    line-height: 1.2;
  }
}

.optional-upload-link {
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 72rpx;
  margin-bottom: 8rpx;

  text {
    font-size: 26rpx;
    color: #1e3a2f;
    font-weight: 500;
  }
}

.complete-section {
  margin-top: 24rpx;
  padding-top: 24rpx;
  border-top: 1rpx solid #eef1e2;
}

.completion-panel {
  margin-bottom: 24rpx;
}

.completion-title {
  font-size: 28rpx;
  font-weight: 600;
  color: #26261f;
  margin-bottom: 16rpx;
}

.completion-options {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 12rpx;
}

.completion-option {
  height: 88rpx;
  border: 2rpx solid #e5e8d4;
  border-radius: 8rpx;
  background-color: #f7f8f2;
  display: flex;
  align-items: center;
  justify-content: center;

  text {
    font-size: 26rpx;
    color: #1e3a2f;
    white-space: nowrap;
  }

  &.active {
    background-color: #1e3a2f;
    border-color: #1e3a2f;

    text {
      color: #f3eddd;
      font-weight: 600;
    }
  }
}

.completion-input-row {
  margin-top: 16rpx;
  height: 80rpx;
  padding: 0 20rpx;
  border: 2rpx solid #e5e8d4;
  border-radius: 8rpx;
  display: flex;
  align-items: center;
  background-color: #fbfcf7;
}

.completion-input-label {
  font-size: 26rpx;
  color: #26261f;
  margin-right: 16rpx;
  flex-shrink: 0;
}

.completion-input {
  flex: 1;
  min-width: 0;
  height: 72rpx;
  font-size: 28rpx;
  color: #26261f;
}

.completion-input-unit {
  font-size: 26rpx;
  color: #6b6653;
  margin-left: 12rpx;
  flex-shrink: 0;
}

.completion-placeholder {
  color: #6b6653;
  font-size: 26rpx;
}

.bottom-action-bar {
  position: fixed;
  left: 0;
  right: 0;
  bottom: 0;
  z-index: 999;
  padding: 12rpx 32rpx calc(16rpx + env(safe-area-inset-bottom));
  background-color: #fff;
  border-top: 1rpx solid #eef1e2;
  box-shadow: 0 -4rpx 16rpx rgba(30, 46, 36, 0.06);

  .bar-hint {
    display: block;
    padding: 0 4rpx 10rpx;
    font-size: 24rpx;
    color: #8a5a00;
    text-align: center;
  }

  .bar-buttons {
    display: flex;
    gap: 16rpx;
  }
}

.bar-primary,
.bar-secondary {
  flex: 1;
  height: 88rpx;
  line-height: 88rpx;
  border: none;
  border-radius: 12rpx;
  font-size: 28rpx;
  font-weight: 600;
  text-align: center;
}

.bar-primary {
  background-color: #1e3a2f;
  color: #f3eddd;
}

.bar-secondary {
  background-color: #eef2e4;
  color: #1e3a2f;
}

.tasting-badge {
  display: inline-block;
  padding: 6rpx 16rpx;
  border-radius: 999rpx;
  background-color: #f6efe0;
  color: #7a5c28;
  border: 1rpx solid #e8d5b0;
  font-size: 22rpx;
  font-weight: 600;
}

.tasting-spec-text {
  color: #7a5c28;
  font-weight: 600;
}

.tasting-portion-card {
  background-color: #fbf8f0;
  border: 1rpx solid #e8d5b0;
}

.tasting-portion-summary {
  display: flex;
  flex-direction: column;
  gap: 8rpx;
}

.tasting-portion-main {
  font-size: 32rpx;
  font-weight: 700;
  color: #7a5c28;
}

.tasting-portion-sub {
  font-size: 24rpx;
  color: #6b6653;
  line-height: 1.5;
}

.tasting-no-photo-box {
  background-color: #fbf8f0;
  border: 1rpx solid #e8d5b0;
  border-radius: 12rpx;
  padding: 24rpx;
  display: flex;
  flex-direction: column;
  gap: 12rpx;
}

.tasting-no-photo-title {
  font-size: 28rpx;
  font-weight: 600;
  color: #7a5c28;
}

.tasting-no-photo-hint {
  font-size: 24rpx;
  color: #6b6653;
  line-height: 1.5;
}

.actual-bags-row {
  display: flex;
  align-items: center;
  gap: 12rpx;
  margin-top: 8rpx;
}

.actual-bags-label {
  font-size: 26rpx;
  color: #26261f;
  font-weight: 500;
}

.actual-bags-input {
  width: 140rpx;
  height: 68rpx;
  padding: 0 16rpx;
  background-color: #ffffff;
  border: 1rpx solid #d8cfb8;
  border-radius: 8rpx;
  font-size: 30rpx;
  font-weight: 600;
  color: #1e3a2f;
  text-align: center;
}

.actual-bags-unit {
  font-size: 26rpx;
  color: #6b6653;
}

/* 顺手自用卡片（完工页可选模块） */
.self-use-card {
  margin-top: 20rpx;
  background-color: #ffffff;
  border: 1rpx solid #dfe5da;
  border-radius: 18rpx;
  overflow: hidden;

  &.active {
    background-color: #fffbf2;
    border-color: #e7c88d;
  }
}

.self-use-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 22rpx 24rpx;
}

.self-use-header-left {
  display: flex;
  align-items: center;
  gap: 12rpx;
}

.self-use-title {
  font-size: 26rpx;
  font-weight: 600;
  color: #1e3a2f;
}

.self-use-badge {
  padding: 2rpx 14rpx;
  font-size: 24rpx;
  font-weight: 600;
  color: #ffffff;
  background-color: #8e5210;
  border-radius: 999rpx;
}

.self-use-toggle {
  font-size: 22rpx;
  color: #7a8a80;
}

.self-use-collapsed-hint {
  padding: 0 24rpx 20rpx;
  margin-top: -6rpx;
  font-size: 22rpx;
  color: #7a8a80;
  line-height: 1.5;
}

.self-use-body {
  padding: 16rpx 24rpx 24rpx;
  border-top: 1rpx solid #f1dfba;
}

.self-use-desc {
  display: block;
  margin-bottom: 16rpx;
  font-size: 22rpx;
  color: #6b6653;
  line-height: 1.5;
}

.self-use-group {
  margin-bottom: 18rpx;
}

.self-use-group-title {
  display: block;
  margin-bottom: 10rpx;
  font-size: 24rpx;
  font-weight: 600;
  color: #1e3a2f;

  &.extra {
    color: #8e5a1d;
  }
}

.self-use-item-card {
  padding: 16rpx 18rpx;
  margin-bottom: 12rpx;
  background-color: #ffffff;
  border: 1rpx solid #efe0bf;
  border-radius: 14rpx;

  &.extra {
    border-color: #e6bf78;
  }
}

.self-use-item-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12rpx;
}

.self-use-extra-name-wrap {
  display: flex;
  align-items: center;
  gap: 12rpx;
}

.self-use-item-name {
  font-size: 26rpx;
  font-weight: 500;
  color: #1e3a2f;
}

.self-use-remove {
  font-size: 22rpx;
  color: #c0392b;
}

.self-use-input-wrap {
  display: flex;
  align-items: center;
  gap: 8rpx;
}

.self-use-input {
  width: 130rpx;
  height: 58rpx;
  padding: 0 14rpx;
  font-size: 26rpx;
  font-weight: 600;
  color: #1e3a2f;
  text-align: right;
  background-color: #fbfcf7;
  border: 1rpx solid #cfd8cc;
  border-radius: 10rpx;
}

.self-use-unit {
  font-size: 22rpx;
  color: #7a8a80;
}

.self-use-quick-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 10rpx;
  margin-top: 12rpx;
}

.self-use-quick-label {
  font-size: 22rpx;
  color: #7a8a80;
}

.self-use-quick-chip {
  padding: 6rpx 16rpx;
  font-size: 22rpx;
  color: #1e3a2f;
  background-color: #eef2ec;
  border-radius: 10rpx;
}

.self-use-add-btn {
  width: 100%;
  height: 74rpx;
  line-height: 74rpx;
  font-size: 24rpx;
  font-weight: 500;
  color: #8e5a1d;
  background-color: #ffffff;
  border: 1rpx dashed #dca856;
  border-radius: 14rpx;
}

.self-use-recorded-box {
  margin-top: 18rpx;
  padding: 18rpx 20rpx;
  background-color: #fffbf2;
  border: 1rpx solid #eedcb6;
  border-radius: 16rpx;
}

.self-use-recorded-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 10rpx;
}

.self-use-recorded-title {
  font-size: 24rpx;
  font-weight: 600;
  color: #8e5a1d;
}

.self-use-recorded-meta {
  font-size: 20rpx;
  color: #9b8864;
}

.self-use-recorded-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 8rpx 0;
  border-top: 1rpx solid #f4e8cd;
}

.self-use-recorded-name {
  font-size: 24rpx;
  color: #26261f;
}

.self-use-recorded-delta {
  font-size: 24rpx;
  font-weight: 600;
  color: #b4553f;
}

.self-use-retry-box {
  margin-top: 18rpx;
  padding: 20rpx;
  background-color: #fff4e5;
  border: 1rpx solid #e4a951;
  border-radius: 16rpx;
}

.self-use-retry-title {
  font-size: 26rpx;
  font-weight: 600;
  color: #9e5308;
}

.self-use-retry-desc {
  margin-top: 6rpx;
  font-size: 22rpx;
  color: #7c582b;
  line-height: 1.5;
}

.self-use-retry-list {
  display: flex;
  flex-wrap: wrap;
  gap: 10rpx;
  margin-top: 12rpx;
}

.self-use-retry-chip {
  padding: 4rpx 14rpx;
  font-size: 22rpx;
  color: #8e5a1d;
  background-color: #ffffff;
  border: 1rpx solid #e6c68a;
  border-radius: 999rpx;
}

.self-use-retry-btn {
  margin-top: 16rpx;
  height: 76rpx;
  line-height: 76rpx;
  font-size: 26rpx;
  font-weight: 600;
  color: #ffffff;
  background-color: #8e5210;
  border-radius: 999rpx;
}

.picker-mask {
  position: fixed;
  inset: 0;
  z-index: 120;
  display: flex;
  flex-direction: column;
  justify-content: flex-end;
  background-color: rgba(18, 28, 22, 0.45);
}

.picker-drawer {
  display: flex;
  flex-direction: column;
  max-height: 78vh;
  padding: 26rpx 26rpx calc(26rpx + env(safe-area-inset-bottom));
  background-color: #fbfcf7;
  border-radius: 32rpx 32rpx 0 0;
  box-sizing: border-box;
}

.picker-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 16rpx;
}

.picker-title {
  font-size: 30rpx;
  font-weight: 600;
  color: #1e3a2f;
}

.picker-close {
  font-size: 24rpx;
  color: #7a8a80;
}

.picker-search {
  height: 68rpx;
  padding: 0 24rpx;
  margin-bottom: 14rpx;
  font-size: 26rpx;
  background-color: #ffffff;
  border: 1rpx solid #dfe5da;
  border-radius: 999rpx;
}

.picker-tabs {
  display: flex;
  gap: 12rpx;
  margin-bottom: 14rpx;
}

.picker-tab {
  padding: 8rpx 22rpx;
  font-size: 24rpx;
  color: #4b5b51;
  background-color: #eef2ec;
  border-radius: 999rpx;

  &.active {
    color: #fbfcf7;
    background-color: #1e3a2f;
  }
}

.picker-list {
  flex: 1;
  min-height: 240rpx;
  max-height: 520rpx;
  padding: 0 14rpx;
  background-color: #ffffff;
  border: 1rpx solid #e4e9df;
  border-radius: 18rpx;
  box-sizing: border-box;
}

.picker-empty {
  padding: 60rpx 0;
  font-size: 24rpx;
  color: #8d9991;
  text-align: center;
}

.picker-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 20rpx 6rpx;
  border-bottom: 1rpx solid #eef2ec;

  &:last-child {
    border-bottom: none;
  }
}

.picker-row-left {
  display: flex;
  align-items: center;
  gap: 10rpx;
}

.picker-type-tag {
  padding: 2rpx 10rpx;
  font-size: 20rpx;
  color: #4b5b51;
  background-color: #eef2ec;
  border-radius: 8rpx;
}

.picker-name {
  font-size: 26rpx;
  font-weight: 500;
  color: #1e3a2f;
}

.picker-stock {
  font-size: 22rpx;
  color: #7a8a80;
}

.supplement-switch-banner {
  background: #fefaf0 !important;
  border: 1rpx solid #eed9a8 !important;
}

.supplement-switch-title {
  color: #9a6311 !important;
}

.supplement-switch-row {
  display: flex;
  flex-direction: column;
  gap: 4rpx;
  padding: 8rpx 0;
}

.supplement-switch-main {
  font-size: 26rpx;
  font-weight: 700;
  color: #7c4f0c;
}

.supplement-switch-reason {
  font-size: 22rpx;
  color: #6b6653;
  line-height: 1.45;
}
</style>
