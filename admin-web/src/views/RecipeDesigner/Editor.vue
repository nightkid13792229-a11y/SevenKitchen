<template>
  <div class="designer-editor">
    <div class="editor-header">
      <el-button :icon="ArrowLeft" text @click="goBack">返回</el-button>
      <div class="header-info">
        <span class="draft-name">{{ seriesDisplayName }}</span>
        <el-button
          v-if="draft?.seriesId && !isReadOnlyPreview"
          size="small"
          text
          :icon="EditPen"
          class="rename-series-btn"
          @click="openRenameDialog"
        >改名</el-button>
        <!--
          设计模式标识（2026-10-29）：产品线 / 订单定制一目了然。
          订单定制还会在下方显示本单横幅；这里的标签保证两种模式都有明确归属。
        -->
        <el-tag
          size="small"
          effect="plain"
          :type="isOrderDesign ? 'warning' : 'primary'"
          class="design-mode-tag"
          :title="isOrderDesign
            ? '订单定制食谱：绑定顾客订单，不上橱窗'
            : '产品线食谱：按生命阶段设计，入仓后可整系列发布'"
        >{{ isOrderDesign ? '订单定制' : '产品线' }}</el-tag>
        <span v-if="draft?.seriesLifeStage" class="stage-tag">
          {{ stageLabel }}
        </span>
        <el-dropdown
          v-if="stageSwitchVisible && !isReadOnlyPreview"
          trigger="click"
          @command="handleTopStageDropdownCommand"
        >
          <el-button size="small" class="stage-switch-btn" :loading="switchingStage">
            切换阶段<el-icon class="el-icon--right"><ArrowDown /></el-icon>
          </el-button>
          <template #dropdown>
            <el-dropdown-menu v-if="!isOrderDesign">
              <el-dropdown-item
                v-for="(label, lifeStage) in SERIES_LIFE_STAGE_LABELS"
                :key="lifeStage"
                :command="lifeStage"
                :disabled="lifeStage === draft?.seriesLifeStage"
              >
                {{ label }}<span v-if="lifeStage === draft?.seriesLifeStage" class="stage-current">（当前）</span>
              </el-dropdown-item>
            </el-dropdown-menu>
            <el-dropdown-menu v-else>
              <el-dropdown-item
                v-for="(label, key) in FEDIAF_DOG_SCENARIO_LABELS"
                :key="key"
                :command="key"
                :disabled="key === draft?.fediafDogScenario"
              >
                {{ label }}<span v-if="key === draft?.fediafDogScenario" class="stage-current">（当前）</span>
              </el-dropdown-item>
            </el-dropdown-menu>
          </template>
        </el-dropdown>
      </div>
      <div class="header-right">
        <el-tooltip
          :content="undoTooltip"
          placement="bottom"
          :show-after="200"
        >
          <span class="history-btn-wrap">
            <el-button
              text
              :icon="RefreshLeft"
              :disabled="!canUndo || isReadOnlyPreview"
              @click="undo"
            >
              撤销<span v-if="undoCount > 0" class="history-count">({{ undoCount }})</span>
            </el-button>
          </span>
        </el-tooltip>
        <el-tooltip
          :content="redoTooltip"
          placement="bottom"
          :show-after="200"
        >
          <span class="history-btn-wrap">
            <el-button
              text
              :icon="RefreshRight"
              :disabled="!canRedo || isReadOnlyPreview"
              @click="redo"
            >
              重做<span v-if="redoCount > 0" class="history-count">({{ redoCount }})</span>
            </el-button>
          </span>
        </el-tooltip>
        <EditorLayoutPopover
          :tier="activeScreenTier"
          :config="activeLayout"
          :is-order-design="isOrderDesign"
          :library-expanded-override="isEphemeralLibraryExpanded"
          @toggle-visible="handleTogglePaneVisible"
          @move-pane="handleMovePane"
          @reorder-pane="handleReorderPane"
          @toggle-sub-item="handleToggleSubItem"
          @toggle-dock-tabs="handleToggleDockTabs"
          @apply-preset="handleApplyLayoutPreset"
          @reset-tier="handleResetLayoutTier"
        />
        <!--
          上线发布 / 交付入口（顶部状态胶囊 + 悬停速览，统一收敛收尾入口，不占用配方明细底部）：
          · 宽屏（≥1550px 画布）展示封面/思路或卖点/步骤 3 项状态；
          · 笔记本及紧凑屏自动收紧为简洁进度徽标，把顶栏宽度留给食谱名称，悬停仍可完整速览。
          · 定制订单（ORDER）：打开「收尾与交付」抽屉；
          · 通用食谱（CATALOG）：入仓检查已整合进「产品线发布」抽屉，统一单入口完成阶段体检与发布。
        -->
        <el-popover
          placement="bottom-end"
          :width="390"
          trigger="hover"
          :show-after="140"
          :hide-after="120"
          :disabled="!draft || initialLoading || launchCheckOpening || launchReadinessVisible || seriesReleaseDrawerVisible"
        >
          <template #reference>
            <el-button
              text
              class="wrapup-status-capsule"
              :class="{
                'is-active': isOrderDesign ? launchReadinessVisible : seriesReleaseDrawerVisible,
                'is-readonly': Boolean(draft && !initialLoading && wrapupStatus.capsuleTone === 'readonly'),
                'is-ready': Boolean(draft && !initialLoading && wrapupStatus.capsuleTone === 'ready'),
                'is-incomplete': Boolean(draft && !initialLoading && wrapupStatus.capsuleTone === 'incomplete')
              }"
              data-testid="wrapup-status-capsule"
              :type="(isOrderDesign ? launchReadinessVisible : seriesReleaseDrawerVisible) ? 'primary' : 'default'"
              :icon="CircleCheck"
              :disabled="!draft || initialLoading"
              :loading="launchCheckOpening"
              @click="openLaunchReadiness"
            >
              <span class="wrapup-capsule-label">{{ isReadOnlyPreview ? '查看收尾档案' : (isOrderDesign ? '收尾与交付' : '产品线发布') }}</span>
              <template v-if="draft && !initialLoading">
                <span class="wrapup-capsule-sep" aria-hidden="true" />
                <span
                  v-if="activeScreenTier === 'wide'"
                  class="wrapup-capsule-pills"
                  data-testid="wrapup-capsule-full"
                >
                  <span
                    class="wrapup-capsule-item"
                    :class="`is-${wrapupStatus.coverTone}`"
                  >{{ wrapupStatus.coverLabel }}</span>
                  <span class="wrapup-capsule-dot" aria-hidden="true">·</span>
                  <span
                    class="wrapup-capsule-item"
                    :class="`is-${wrapupStatus.summaryTone}`"
                  >{{ wrapupStatus.summaryLabel }}</span>
                  <span class="wrapup-capsule-dot" aria-hidden="true">·</span>
                  <span
                    class="wrapup-capsule-item"
                    :class="`is-${wrapupStatus.stepsTone}`"
                  >{{ wrapupStatus.stepsLabel }}</span>
                </span>
                <span
                  v-else
                  class="wrapup-capsule-compact"
                  :class="`is-${wrapupStatus.compactBadgeTone}`"
                  data-testid="wrapup-capsule-compact"
                >{{ wrapupStatus.compactBadgeText }}</span>
              </template>
            </el-button>
          </template>
          <EditorWrapupPreviewCard
            v-if="draft && !initialLoading"
            :is-order-design="isOrderDesign"
            :read-only="isReadOnlyPreview"
            :cover-url="wrapupStatus.coverUrl"
            :summary-text="wrapupStatus.summaryText"
            :step-count="wrapupStatus.stepCount"
            @open="openLaunchReadiness"
          />
        </el-popover>
        <el-button
          v-if="!isOrderDesign && canRevertOfficial"
          text
          :loading="reverting"
          :disabled="!draft"
          title="丢弃未发布修改，恢复到最近一次发布的正式版本"
          @click="handleRevert"
        >恢复正式版</el-button>
        <el-button
          text
          :icon="Refresh"
          :loading="manualRefreshing"
          :disabled="!draft"
          title="从服务端重新拉取最新配方、特殊营养目标、步骤与封面"
          @click="handleManualRefresh"
        >刷新最新</el-button>
        <span class="save-status" :class="saveStatus" :title="saveError || undefined">
          <el-icon v-if="saveStatus === 'saving'"><Loading /></el-icon>
          <el-icon v-else-if="saveStatus === 'error' || saveStatus === 'conflict'"><WarningFilled /></el-icon>
          <el-icon v-else><CircleCheckFilled /></el-icon>
          {{ saveStatusText }}
          <el-button
            v-if="saveStatus === 'error' && !willAutoRetry"
            size="small"
            link
            type="danger"
            @click="retryManualSave"
          >重试</el-button>
          <el-button
            v-else-if="saveStatus === 'conflict'"
            size="small"
            link
            type="warning"
            @click="resolveConflictByReload"
          >刷新最新</el-button>
        </span>
      </div>
    </div>

    <!--
      外部 Agent / 跨页更新提示横幅（Option B：顶部醒目提醒，由人确认后点击刷新）
    -->
    <div v-if="externalUpdateBannerVisible" class="external-update-banner" data-testid="external-update-banner">
      <div class="external-update-banner__text">
        <el-icon class="external-update-banner__icon"><WarningFilled /></el-icon>
        <span>{{ externalUpdateBannerText }}</span>
      </div>
      <div class="external-update-banner__actions">
        <el-button
          size="small"
          type="primary"
          :loading="manualRefreshing"
          @click="handleManualRefresh"
        >立即刷新最新</el-button>
        <el-button
          size="small"
          text
          @click="externalUpdateBannerVisible = false"
        >稍后</el-button>
      </div>
    </div>

    <div v-if="isReadOnlyPreview" class="readonly-preview-banner" data-testid="readonly-preview-banner">
      <span>已交付配方（只读查看模式）—— 历史交付版本已锁定不可直接编辑；如需改稿请从订单详情发起售后调整。</span>
    </div>

    <!--
      本单设计模式（2026-10-22）：
      从订单设计工作台进入的草稿锁定本单狗狗，草稿本身不直接发布到橱窗；
      管理员在这里把这一份「加入本单待提交」，N 份齐了再回工作台一次性交付。
    -->
    <div v-if="orderId" class="order-design-banner">
      <div class="order-design-banner__info">
        <span class="order-design-banner__badge">本单设计</span>
        <span class="order-design-banner__order">订单 {{ orderId }}</span>
        <span v-if="orderDesignWorkspace?.dogName" class="order-design-banner__dog">
          · {{ orderDesignWorkspace.dogName }}
        </span>
        <span>· 本单 {{ orderDesignWorkspace?.quantity ?? 0 }} 份</span>
        <span>· 已就绪 {{ orderDesignWorkspace?.readyCount ?? 0 }} / {{ orderDesignWorkspace?.quantity ?? 0 }} 份</span>
        <el-tag
          v-if="currentOrderSlot"
          size="small"
          :type="orderDesignStatusTagType(currentOrderSlot.status)"
          effect="plain"
        >
          {{ orderDesignStatusLabel(currentOrderSlot.status) }}
        </el-tag>
        <el-tag
          v-if="currentOrderSlot?.stale"
          size="small"
          type="danger"
          effect="plain"
        >
          有新改动未重新入仓
        </el-tag>
      </div>
      <div class="order-design-banner__actions">
        <span v-if="!isAdmin" class="order-design-banner__lock">
          {{ ADMIN_ONLY_TIP }}：加入本单待提交
        </span>
        <el-button size="small" text @click="backToOrderWorkspace">
          返回本单工作台
        </el-button>
      </div>
      <div
        v-if="currentOrderSlot?.stageWarning"
        class="order-design-banner__warning"
      >
        {{ currentOrderSlot.stageWarning }}（只提示，不影响加入待提交）
      </div>
      <div
        v-if="currentOrderSlot?.stale"
        class="order-design-banner__warning"
      >
        这份食谱在加入待提交后又改过；请重新上线检查并加入待提交，否则交付会用旧版本。
      </div>
    </div>

    <div ref="editorBodyRef" class="editor-body" :data-screen-tier="activeScreenTier">
      <!-- 板块 1：原料库（v-show 保活，避免收起再展开重复拉取） -->
      <div
        v-show="activeLayout.visible.library && !isLibraryCollapsed"
        class="pane pane-library"
        data-testid="pane-library"
        :style="{ width: activeLayout.widths.library + 'px', order: slotOrderMap.library }"
      >
        <div class="pane-title">
          <span>原料库</span>
          <el-button
            size="small"
            text
            @click="setPaneCollapsed('library', true)"
          >收起</el-button>
        </div>
        <IngredientLibrary
          :scenario="draft?.fediafDogScenario"
          :disabled="isReadOnlyPreview"
          :allergen-keywords="dogAllergenKeywords"
          @add="handleAddOption"
        />
      </div>
      <div
        v-if="activeLayout.visible.library && isLibraryCollapsed"
        class="pane-collapsed-strip"
        data-testid="expand-library-btn"
        :style="{ order: slotOrderMap.library }"
        title="点击展开原料库"
        @click="setPaneCollapsed('library', false)"
      >
        <span>展开原料库</span>
      </div>

      <!-- 板块 2：配方明细（核心弹性列，始终显示） -->
      <div
        ref="itemsPaneRef"
        class="pane pane-items"
        data-testid="pane-items"
        :style="{ order: slotOrderMap.items }"
      >
        <div class="pane-title">
          <span>配方明细</span>
            <span class="item-count">
              原料 {{ items.length }} 种<span v-if="items.length">（食材 {{ foodItemCount }} · 补剂 {{ supplementItemCount }}）</span> · 总重 {{ includedTotalWeightText }}
            </span>
            <el-button
              v-if="items.length > 0 && !isReadOnlyPreview"
              size="small"
              text
              type="primary"
              title="按目标总重等比缩放所有克重食材"
              @click="openWeightScalePrompt"
            >等比缩放</el-button>
          </div>
        <div v-loading="initialLoading" class="item-list">
          <el-empty v-if="!initialLoading && items.length === 0" description="从左侧原料库点击食材加入配方" />
          <template v-if="items.length > 0">
            <!--
              列头（2026-10-29）：只在有原料时出现；
              排序 / 操作两列按老板要求不写字，只留位置。
            -->
            <div class="item-col-head">
              <div class="col-cell" aria-hidden="true"></div>
              <div class="col-cell col-center">类型</div>
              <div class="col-cell">原料 / 营养档案</div>
              <div
                class="col-cell"
                title="极简动作简写，如：去油、打碎 / 水煮、切碎（≤10 字）"
              >预处理方式<span class="col-hint">?</span></div>
              <div class="col-cell col-center">用量</div>
              <div class="col-cell col-right">占比</div>
              <div class="col-cell col-center">计入评估</div>
              <div class="col-cell" aria-hidden="true"></div>
            </div>
            <div class="item-list-body">
              <draggable
                v-model="items"
                item-key="clientKey"
                handle=".drag-handle"
                :disabled="isReadOnlyPreview"
                animation="150"
                ghost-class="drag-ghost"
                @start="handleReorderStart"
                @end="handleReorder"
              >
                <template #item="{ element }">
                  <div
                    class="item-row"
                    :data-client-key="getItemClientKey(element)"
                    :class="{
                      'item-row-excluded': element.includeInAssessment === false,
                      'item-row-highlight': highlightedKeys.has(getItemClientKey(element))
                    }"
                  >
                    <div class="drag-handle">
                      <el-icon><Rank /></el-icon>
                    </div>
                    <span class="item-type-tag" :class="itemTypeTagClass(element)">{{ itemTypeLabel(element) }}</span>
                    <div class="item-main">
                      <div class="item-name">{{ itemDisplayName(element) }}</div>
                      <div class="item-meta">
                        <template v-if="element.profiles && element.profiles.length > 1">
                          <select
                            class="item-profile-select"
                            :disabled="isReadOnlyPreview"
                            :value="element.nutritionFoodId || ''"
                            @change="(e: Event) => onSwitchNutritionProfile(element, (e.target as HTMLSelectElement).value)"
                          >
                            <option
                              v-for="profile in element.profiles"
                              :key="profile.nutritionFoodId"
                              :value="profile.nutritionFoodId"
                            >{{ formatProfileOptionLabel(profile) }}</option>
                          </select>
                          <el-tooltip
                            v-if="element.profileMemorySource === 'DEFAULT_NEW'"
                            content="该原料暂无历史生熟选择记录，暂按默认档案填入，可在此直接切换"
                            placement="top"
                          >
                            <span class="profile-memory-badge">首用默认</span>
                          </el-tooltip>
                        </template>
                        <span v-else class="item-profile-name">{{ itemProfileName(element) }}</span>
                      </div>
                    </div>
                    <!--
                      预处理方式与重量 / 占比 / 开关 / 删除同排（2026-10-22）：
                      名称和营养档案留在左侧；名称下面不再放预处理控件。
                      Tab 顺序只保留每行的重量输入：其余控件显式 tabindex=-1
                      （ElAutocomplete / ElSwitch 均支持 tabindex prop，ElButton 透传原生属性）。
                    -->
                    <div class="item-controls">
                      <div class="item-preparation-inline">
                        <!-- 宽屏由列头说明（见 --item-grid）；窄屏列头收起时才显示 -->
                        <span class="preparation-label" :title="PREPARATION_FIELD_LABEL">{{ PREPARATION_FIELD_LABEL }}</span>
                        <!--
                          2026-10-26：输入框直接显示原文字，历史文案作为下拉建议。
                          不再从字典选择，也不再显示「人工/自动」来源标签。
                        -->
                        <PreparationMethodField
                          class="preparation-method-field"
                          :model-value="element.preparationMethod || ''"
                          :label="element.preparationMethodLabel || ''"
                          :ingredient-id="element.ingredientId"
                          :nutrition-food-id="element.nutritionFoodId"
                          :disabled="isReadOnlyPreview"
                          :tabindex="-1"
                          @change="(value: string | null) => onPreparationMethodChange(element, value)"
                        />
                      </div>
                      <div class="weight-editor">
                        <el-input-number
                          :model-value="element.weightG"
                          :min="0"
                          :precision="2"
                          :controls="false"
                          :disabled="isReadOnlyPreview"
                          size="small"
                          class="weight-input"
                          @update:model-value="(value: number | undefined) => onWeightChange(element, value)"
                        />
                        <span class="weight-unit">{{ itemUnitLabel(element) }}</span>
                      </div>
                      <div class="item-ratio-column">
                        <span v-if="shouldShowWeightRatio(element)" class="item-ratio">{{ weightRatioLabel(element) }}</span>
                      </div>
                      <div class="item-action-stack">
                        <el-switch
                          :model-value="element.includeInAssessment !== false"
                          :disabled="isReadOnlyPreview"
                          size="small"
                          :tabindex="-1"
                          @change="(value: string | number | boolean) => onToggleInclude(element, Boolean(value))"
                        />
                        <el-button
                          size="small"
                          text
                          type="danger"
                          :disabled="isReadOnlyPreview"
                          :icon="Delete"
                          :tabindex="-1"
                          @click="handleRemoveItem(element)"
                        />
                      </div>
                    </div>
                    <span
                      v-if="itemPreparationHint(element)"
                      class="item-preparation-hint"
                    >{{ itemPreparationHint(element) }}</span>

                    <!--
                      补剂目标营养素 + 当前实际添加浓度（2026-10-22）：
                      浓度按「评估总重量」实时计算，改用量 / 配方总重 / 目标后自动重算。
                    -->
                    <div v-if="isSupplementItem(element)" class="item-supplement-row">
                      <template v-if="itemSupplementTargetViews(element).length">
                        <el-tag
                          v-for="target in itemSupplementTargetViews(element)"
                          :key="target.fieldPath"
                          size="small"
                          :type="target.valuePerKg === null ? 'danger' : 'warning'"
                          effect="plain"
                          :title="target.valuePerKg === null ? '当前档案缺该字段或配方总重量未知，无法计算添加浓度' : '每 kg 配方实际添加浓度'"
                        >
                          {{ target.text }}
                        </el-tag>
                      </template>
                      <span v-else class="item-target-missing">
                        未设置目标营养素（保存 / 发布会被拒绝）
                      </span>
                      <el-button
                        v-if="!isReadOnlyPreview"
                        size="small"
                        text
                        type="primary"
                        :tabindex="-1"
                        @click="openSupplementTargetEditor(element)"
                      >修改目标</el-button>
                    </div>
                  </div>
                </template>
              </draggable>
            </div>
          </template>
        </div>
      </div>

      <!-- 板块 4：营养评估（v-show 单实例保活，收起/隐藏不丢滚动位置与分组展开态） -->
      <div
        v-show="activeLayout.visible.assessment && !activeLayout.collapsed.assessment"
        class="pane pane-right"
        data-testid="pane-assessment"
        :style="{ width: activeLayout.widths.assessment + 'px', order: slotOrderMap.assessment }"
      >
        <div v-if="assessing" class="assessing-bar" />
        <div class="pane-title">
          <span>营养评估</span>
          <div class="pane-title__actions">
            <el-button
              v-if="!isReadOnlyPreview"
              size="small"
              text
              type="primary"
              :disabled="!draft || items.length === 0"
              data-testid="open-supplement-solver-btn"
              @click="openSupplementSolver"
            >补剂试算</el-button>
            <el-button
              size="small"
              text
              data-testid="collapse-assessment-btn"
              @click="setPaneCollapsed('assessment', true)"
            >收起</el-button>
          </div>
        </div>
        <div class="assessment-pane">
          <AssessmentPanel
            ref="assessmentPanelRef"
            :assessment="assessment"
            :loading-inputs="assessmentLoading"
            :scenario="draft?.fediafDogScenario"
            :on-update-item-weight="applyItemWeight"
            :load-contributors="loadAssessmentContributors"
            @add-ingredient="handleAddOption"
          />
        </div>
      </div>
      <div
        v-if="activeLayout.visible.assessment && activeLayout.collapsed.assessment"
        class="pane-collapsed-strip"
        data-testid="expand-assessment-btn"
        :style="{ order: slotOrderMap.assessment }"
        title="点击展开营养评估"
        @click="setPaneCollapsed('assessment', false)"
      >
        <span>展开营养评估</span>
      </div>

      <!--
        板块 3 & 5 联合宿主（关键比例与宏量 + 爱犬信息/系列与定位）：
        - 非标签合并模式下使用 display: contents，两个子板块作为独立弹性列各自服从 CSS order 与栏宽；
        - 标签合并模式下切换为单列 flex 容器，顶部展示可收起的标签头；
        - 全程单实例挂载（v-show），隐藏、收起或跨屏切标签页都不会卸载 DogInsightPanel，
          确保左侧原料库的过敏原红线预警永不丢失、不重复请求且保留内部浏览状态。
      -->
      <div
        v-show="!isDockActive || !activeLayout.dockCollapsed"
        class="aux-dock-group"
        :class="{ 'is-docked': isDockActive }"
        :data-testid="isDockActive ? 'pane-auxiliary-dock' : undefined"
        :style="isDockActive ? { width: Math.max(activeLayout.widths.dashboard, DOCK_MIN_WIDTH) + 'px', order: slotOrderMap.dock } : undefined"
      >
        <div v-if="isDockActive" class="dock-tabs">
          <div class="dock-tabs__nav">
            <button
              type="button"
              class="dock-tab"
              :class="{ 'is-active': activeLayout.activeDockTab === 'dashboard' }"
              data-testid="dock-tab-dashboard"
              @click="setActiveDockTab('dashboard')"
            >比例与宏量</button>
            <button
              type="button"
              class="dock-tab"
              :class="{ 'is-active': activeLayout.activeDockTab === 'insight' }"
              data-testid="dock-tab-insight"
              @click="setActiveDockTab('insight')"
            >{{ isOrderDesign ? '爱犬信息' : '系列与定位' }}</button>
          </div>
          <el-button
            size="small"
            text
            data-testid="collapse-dock-btn"
            @click="setDockCollapsed(true)"
          >收起</el-button>
        </div>

        <!-- 板块 3：关键比例与宏量 -->
        <div
          v-show="isDockActive ? activeLayout.activeDockTab === 'dashboard' : (activeLayout.visible.dashboard && !activeLayout.collapsed.dashboard)"
          class="pane pane-dashboard"
          :class="{ 'is-docked-child': isDockActive }"
          data-testid="pane-dashboard"
          :style="isDockActive ? undefined : { width: activeLayout.widths.dashboard + 'px', order: slotOrderMap.dashboard }"
        >
          <div v-if="assessing" class="assessing-bar" />
          <div v-if="!isDockActive" class="pane-title">
            <span>关键比例与宏量</span>
            <el-button
              size="small"
              text
              data-testid="collapse-dashboard-btn"
              @click="setPaneCollapsed('dashboard', true)"
            >收起</el-button>
          </div>
          <div class="dashboard-pane">
            <GaugePanel v-if="activeLayout.showGauge" :assessment="assessment" />
            <MacroCompositionPanel v-if="activeLayout.showMacro" :assessment="assessment" />
            <div
              v-if="!activeLayout.showGauge && !activeLayout.showMacro"
              class="dashboard-empty-tip"
            >
              仪表盘与宏量表均已隐藏，可在顶部「布局」中重新勾选显示。
            </div>
          </div>
        </div>

        <!-- 板块 5：爱犬信息 / 系列与定位（单实例 v-show 保活，过敏原红线与 refresh 永不断链） -->
        <div
          v-show="isDockActive ? activeLayout.activeDockTab === 'insight' : (activeLayout.visible.insight && !activeLayout.collapsed.insight)"
          class="pane pane-dog"
          :class="{ 'is-docked-child': isDockActive }"
          data-testid="pane-insight"
          :style="isDockActive ? undefined : { width: activeLayout.widths.insight + 'px', order: slotOrderMap.insight }"
        >
          <div v-if="!isDockActive" class="pane-title">
            <span>{{ isOrderDesign ? '爱犬信息' : '系列与定位' }}</span>
            <el-button
              size="small"
              text
              data-testid="collapse-insight-btn"
              @click="setPaneCollapsed('insight', true)"
            >收起</el-button>
          </div>
          <div class="dog-pane">
            <DogInsightPanel
              v-if="isOrderDesign"
              ref="dogInsightRef"
              :dog-id="referenceDogId"
              :draft-id="draft?.id"
              :series-id="seriesId"
              :content-revision="draft?.contentRevision ?? null"
              :read-only="isReadOnlyPreview"
              :lock-reference-dog="Boolean(route.query.orderId)"
              :energy-density-kcal-per-kg="assessment?.energyDensityKcalPerKg ?? null"
              @dog-changed="(dogId: string | null) => (referenceDogId = dogId)"
              @clinical-plan-updated="handleClinicalPlanUpdated"
              @allergens-changed="(list: string[]) => (dogAllergenKeywords = list)"
            />
            <CatalogSeriesInsightPanel
              v-else
              ref="catalogInsightRef"
              :series-id="seriesId"
              :draft-id="draft?.id || currentDraftId"
              :content-revision="draft?.contentRevision ?? null"
              :read-only="isReadOnlyPreview"
              :current-item-count="items.length"
              :current-items="items"
              :energy-density-kcal-per-kg="assessment?.energyDensityKcalPerKg ?? null"
              @switch-stage="handleSwitchStageByLifeStage"
              @copied-ingredients="handleCatalogIngredientsCopied"
              @open-series-release="openSeriesReleaseDrawerInEditor"
              @dog-changed="(dogId: string | null) => (referenceDogId = dogId)"
              @taxonomy-updated="freshSeriesTouched = true"
              @clinical-plan-updated="handleClinicalPlanUpdated"
              @allergens-changed="(list: string[]) => (dogAllergenKeywords = list)"
            />
          </div>
        </div>
      </div>

      <!-- 独立板块 / 合并标签栏折叠窄条 -->
      <div
        v-if="!isDockActive && activeLayout.visible.dashboard && activeLayout.collapsed.dashboard"
        class="pane-collapsed-strip"
        data-testid="expand-dashboard-btn"
        :style="{ order: slotOrderMap.dashboard }"
        title="点击展开关键比例与宏量"
        @click="setPaneCollapsed('dashboard', false)"
      >
        <span>展开比例与宏量</span>
      </div>
      <div
        v-if="!isDockActive && activeLayout.visible.insight && activeLayout.collapsed.insight"
        class="pane-collapsed-strip"
        data-testid="expand-insight-btn"
        :style="{ order: slotOrderMap.insight }"
        :title="isOrderDesign ? '点击展开爱犬信息' : '点击展开系列与定位'"
        @click="setPaneCollapsed('insight', false)"
      >
        <span>{{ isOrderDesign ? '展开爱犬信息' : '展开系列与定位' }}</span>
      </div>
      <div
        v-if="isDockActive && activeLayout.dockCollapsed"
        class="pane-collapsed-strip"
        data-testid="expand-dock-btn"
        :style="{ order: slotOrderMap.dock }"
        title="点击展开比例与洞察标签栏"
        @click="setDockCollapsed(false)"
      >
        <span>展开比例与洞察</span>
      </div>

      <!-- 任意两个相邻已展开槽位之间的拖拽分隔线（CSS order 精确夹在两栏中间） -->
      <div
        v-for="splitter in activeSplitters"
        :key="splitter.key"
        class="pane-splitter"
        role="separator"
        aria-orientation="vertical"
        aria-label="调整相邻板块宽度"
        title="左右拖动调整栏宽，双击恢复默认"
        :style="{ order: splitter.order }"
        @pointerdown="startAdjacentResize(splitter.leftId, splitter.rightId, $event)"
        @dblclick="resetAdjacentWidths(splitter.leftId, splitter.rightId)"
      ></div>
    </div>

    <!-- 系列改名（合并命名模型：编辑页与列表、发布页共用同一个系列名） -->
    <el-dialog v-model="renameDialogVisible" title="重命名系列" width="420px">
      <el-input
        v-model="renameForm.name"
        maxlength="12"
        show-word-limit
        placeholder="例如：燕麦鳕鱼猪肉"
      />
      <div class="rename-hint">
        纯食材精简命名、主蛋白放最后、不带竖线「|」，最多 12 个字——多了标签印不下。
      </div>
      <template #footer>
        <el-button @click="renameDialogVisible = false">取消</el-button>
        <el-button type="primary" :loading="renaming" @click="confirmRename">保存</el-button>
      </template>
    </el-dialog>

    <!--
      添加 / 修改补剂目标营养素（2026-10-22）。
      补剂没有目标就不允许加入配方；预选默认目标或当前评估营养素，仍可多选调整。
    -->
    <SupplementTargetDialog
      v-if="supplementTargetDialog"
      v-model="supplementTargetDialogVisible"
      :mode="supplementTargetDialog.mode"
      :ingredient-name="supplementTargetDialog.ingredientName"
      :nutrition-food-name="supplementTargetDialog.nutritionFoodName"
      :profile="supplementTargetDialog.profile"
      :initial-targets="supplementTargetDialog.initialTargets"
      :saving="supplementDialogSaving"
      @confirm="confirmSupplementTargets"
    />

    <!--
      上线检查（2026-10-22）：读取后端共享发布门槛（发布 / 加入待提交同一套判断）。
      产品线与本单设计都可用；只在当前页打开抽屉，不跳转路由。
    -->
    <LaunchReadinessDrawer
      v-model="launchReadinessVisible"
      :draft-id="currentDraftId"
      :draft-name="draft?.series?.name || draft?.name || ''"
      :series-updated-at="draft?.series?.updatedAt ?? null"
      :order-id="orderId"
      :design-id="designId"
      :series-id="seriesId"
      :aftersale-id="aftersaleIdForDrawer"
      :slot-status="currentOrderSlot?.status || ''"
      :read-only="isReadOnlyPreview"
      @published="handleStagePublished"
      @staged="handleOrderStaged"
      @delivered="handleOrderStaged"
      @name-updated="(name: string) => { if (draft) { draft.name = name; if (draft.series) draft.series.name = name } void loadOrderDesignWorkspace() }"
      @draft-content-updated="handleDrawerContentUpdated"
      @open-order-slot="(slot: { seriesId?: string; draftId: string; designId: string }) => { void router.push({ name: 'RecipeDesignerEditor', params: { seriesId: slot.seriesId || seriesId, draftId: slot.draftId }, query: { orderId, designId: slot.designId } }) }"
      @go-to-order-workspace="backToOrderWorkspace"
      @redelivered="handleAftersaleRedelivered"
      @go-to-series-list="goToSeriesListFromCheck"
      @open-series-release="openSeriesReleaseDrawerInEditor"
    />

    <!-- 补剂配比一键试算弹窗 -->
    <SupplementSolverDialog
      v-model="supplementSolverVisible"
      :draft-id="draft?.id || currentDraftId"
      @apply="applySolverActions"
    />

    <!-- 产品线系列发布抽屉（编辑器内原地直达，不再来回跳回列表页） -->
    <SeriesReleaseDrawer
      v-if="!isOrderDesign && seriesId"
      v-model="seriesReleaseDrawerVisible"
      :series-id="seriesId"
      :series-name="seriesDisplayName"
      @saved="handleSeriesReleaseUpdated"
      @released="handleSeriesReleaseUpdated"
      @updated="handleSeriesReleaseUpdated"
      @design-stage="handleSwitchStageByLifeStage"
    />
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { onBeforeRouteLeave, useRoute, useRouter } from 'vue-router'
import { ElMessage, ElMessageBox } from 'element-plus'
import { ArrowDown, ArrowLeft, CircleCheck, CircleCheckFilled, Delete, EditPen, Loading, Rank, Refresh, RefreshLeft, RefreshRight, WarningFilled } from '@element-plus/icons-vue'
import draggable from 'vuedraggable'
import { recipeDesignerApi } from '@/api/recipeDesigner'
import type { CreateRecipeSeriesStageDraftPayload } from '@/api/recipeDesigner'
import { nutritionFoodApi, type NutritionFoodDetail } from '@/api/ingredients'
import { orderRecipeDesignApi } from '@/api/orderRecipeDesign'
import type {
  OrderDesignWorkspace,
  OrderDesignWorkspaceSlot
} from '@/types/orderRecipeDesign'
import { ADMIN_ONLY_TIP, useIsAdmin } from '@/composables/useAdminRole'
import {
  orderDesignStatusLabel,
  orderDesignStatusTagType
} from '@/utils/orderRecipeDesign'
import {
  FEDIAF_DOG_SCENARIO_LABELS,
  type DesignRecipeDraftDetail,
  type DesignerItem,
  type DesignerSupplementTarget,
  type FediafDogScenario,
  type IngredientNutritionProfileOption,
  type RecipeDesignerIngredientOption
} from '@/types/recipeDesigner'
import { useRecipeDesignerAssessment } from '@/composables/useRecipeDesignerAssessment'
import {
  attachItemClientKey,
  generateItemClientKey,
  getItemClientKey,
  hasVisibleBlockingOverlayInDom,
  shouldHandleUndoShortcut,
  useRecipeDesignerHistory
} from '@/composables/useRecipeDesignerHistory'
import {
  useDraftItemsSync
} from '@/composables/useDraftItemsSync'
import { useEditorExternalSync } from '@/composables/useEditorExternalSync'
import IngredientLibrary from './components/IngredientLibrary.vue'
import EditorWrapupPreviewCard from './components/EditorWrapupPreviewCard.vue'
import EditorLayoutPopover from './components/EditorLayoutPopover.vue'
import AssessmentPanel from './components/AssessmentPanel.vue'
import GaugePanel from './components/GaugePanel.vue'
import MacroCompositionPanel from './components/MacroCompositionPanel.vue'
import DogInsightPanel from './components/DogInsightPanel.vue'
import CatalogSeriesInsightPanel from './components/CatalogSeriesInsightPanel.vue'
import SeriesReleaseDrawer from './components/SeriesReleaseDrawer.vue'
import SupplementSolverDialog, { type SolverActionRow } from './components/SupplementSolverDialog.vue'
import SupplementTargetDialog from './components/SupplementTargetDialog.vue'
import PreparationMethodField from './components/PreparationMethodField.vue'
import { PREPARATION_FIELD_LABEL } from '@/constants/preparationField'
import { isTemporarySeriesName } from '@/utils/recipeDesigner/seriesName'
import { resolveEditorWrapupStatus } from '@/utils/recipeDesigner/wrapupStatus'
import {
  clearFreshCreatedSeries,
  getFreshCreatedSeries,
  shouldAttemptDiscardFreshSeries
} from '@/utils/recipeDesigner/freshSeriesDiscard'
import { getApiErrorMessage } from '@/utils/apiError'
import {
  buildRenderSlots,
  createDefaultTierLayout,
  DOCK_MIN_WIDTH,
  EDITOR_LAYOUT_STORAGE_KEY,
  estimateInitialCanvasWidth,
  isAuxiliaryDockActive,
  isSlotExpanded,
  loadEditorLayoutState,
  movePaneInOrder,
  reorderPaneInOrder,
  resetAdjacentSlotWidths,
  resizeAdjacentSlots,
  resolveScreenTier,
  saveSingleTierLayout,
  type CollapsiblePaneId,
  type DockTabId,
  type EditorLayoutStorageState,
  type EditorPaneId,
  type LayoutPresetKey,
  type LayoutScreenTier,
  type ResizableSlotId
} from '@/utils/recipeDesigner/editorLayout'
import LaunchReadinessDrawer from './components/LaunchReadinessDrawer.vue'
import type { DesignRecipeAssessmentResult } from '@/utils/recipeDesigner/assessmentTypes'
import {
  computeSupplementTargetConcentration,
  formatSupplementTargetConcentration,
  listSupplementTargetFieldCandidates,
  normalizeSupplementTargetDefinitions,
  readDefaultSupplementTargets,
  resolveSupplementTargetDefinition,
  resolveSupplementTargetFieldPath,
  type SupplementTargetDefinition
} from '@/utils/recipeDesigner/supplementTargets'
import { preparationBasisMismatchHint } from '@/utils/preparationBasis'
import {
  isSupplementDesignerItem,
  itemIngredientName,
  itemMappingIngredient
} from '@/utils/recipeDesigner/itemIdentity'

/** 兜底烹饪方式选项（后端未提供时使用） */

// 系列生命阶段 → 中文标签（对应后端 SERIES_LIFE_STAGE_LABELS）
const SERIES_LIFE_STAGE_LABELS: Record<string, string> = {
  PUPPY_UNDER_14_WEEKS: '小于 14 周幼犬',
  PUPPY_14_WEEKS_PLUS: '14 周以上幼犬',
  HIGH_ACTIVITY_ADULT: '普通成年犬',
  LOW_ACTIVITY_ADULT_OR_SENIOR: '低能量成年犬 / 老年犬',
  REPRODUCTION: '繁殖期'
}

const route = useRoute()
const router = useRouter()
const draftId = computed(() => String(route.params.draftId || '').trim())
const seriesId = computed(
  () => String(route.params.seriesId || draft.value?.seriesId || '').trim()
)
// 从「订单设计工作台」进入时带上的本单上下文（2026-10-22），改为响应式以支持同页多份槽位切换
const orderId = computed(() => String(route.query.orderId || '').trim())
const designId = computed(() => String(route.query.designId || '').trim())
const isAdmin = useIsAdmin()
const orderDesignWorkspace = ref<OrderDesignWorkspace | null>(null)
/** 本次新建空白系列是否已进行过有效配置（如绑定参考爱犬、改归类、设特殊营养目标） */
const freshSeriesTouched = ref(false)

const currentOrderSlot = computed<OrderDesignWorkspaceSlot | null>(() => {
  if (!designId.value || !orderDesignWorkspace.value) return null
  return (
    orderDesignWorkspace.value.slots.find(
      (slot) => slot.designId === designId.value
    ) ?? null
  )
})

/**
 * 上线检查用的「这次改稿是哪条调整单」（2026-11-24）。
 *
 * 工作台已经加载时以后端为准 —— 交付成功后它会把 id 收回去，
 * 免得同一标签页里再点一次「重新交付」；还没加载时先用地址上的
 * `aftersaleId`（代客发起调整跳转时带上），避免抢在加载前就显示成普通流程。
 */
const aftersaleIdForDrawer = computed(() => {
  if (orderDesignWorkspace.value) {
    return String(orderDesignWorkspace.value.openAftersaleId || '')
  }
  return String(route.query.aftersaleId || '')
})

async function loadOrderDesignWorkspace() {
  if (!orderId.value) return
  try {
    orderDesignWorkspace.value =
      await orderRecipeDesignApi.getWorkspace(orderId.value)
  } catch {
    // 本单进度拉不到不影响编辑；页面至少还能锁定狗狗继续设计
    orderDesignWorkspace.value = null
  }
}

// 进入已发布草稿会自动跳转到修订版，此后用 currentDraftId 跟随最新草稿
const currentDraftId = ref(draftId.value)
const supplementSolverVisible = ref(false)

const dogAllergenKeywords = ref<string[]>([])

const isReadOnlyPreview = computed(
  () =>
    route.query.readonly === '1' ||
    (isOrderDesign.value &&
      currentOrderSlot.value?.status === 'DELIVERED' &&
      !orderDesignWorkspace.value?.openAftersaleId)
)

function handleDrawerContentUpdated(payload: {
  contentRevision?: number | null
  productionSteps?: unknown[]
  coverImageUrl?: string | null
  description?: string | null
  sellingPoint?: string | null
  designRationale?: string | null
}) {
  if (!draft.value) return
  if (
    typeof payload.contentRevision === 'number' &&
    payload.contentRevision > (draft.value.contentRevision ?? 0)
  ) {
    draft.value.contentRevision = payload.contentRevision
  }
  if (Array.isArray(payload.productionSteps)) {
    ;(draft.value as any).productionSteps = payload.productionSteps
    ;(draft.value as any).productionStepsJson = payload.productionSteps
  }
  if (payload.coverImageUrl !== undefined) {
    draft.value.coverImageUrl = payload.coverImageUrl
  }
  if (payload.description !== undefined) {
    draft.value.description = payload.description
  }
  if (payload.sellingPoint !== undefined) {
    draft.value.sellingPoint = payload.sellingPoint
  }
  if (payload.designRationale !== undefined) {
    draft.value.designRationale = payload.designRationale
  }
}

const wrapupStatus = computed(() =>
  resolveEditorWrapupStatus({
    draft: draft.value,
    isOrderDesign: isOrderDesign.value,
    readOnly: isReadOnlyPreview.value
  })
)

async function openSupplementSolver() {
  if (!draft.value || isReadOnlyPreview.value) return
  if (hasPending()) {
    const flushed = await flushNow()
    if (!flushed) {
      ElMessage.warning('请先等待当前配方改动保存成功后再试算补剂')
      return
    }
  }
  supplementSolverVisible.value = true
}

async function applySolverActions(actions: SolverActionRow[]) {
  if (!actions.length || isReadOnlyPreview.value) return
  let changed = 0
  let addedNewItem = false
  const affectedKeys: string[] = []
  for (const act of actions) {
    if (act.op === 'keep') continue
    const targetWeight = Number(act.targetWeightG ?? 0)
    if (act.op === 'remove') {
      const idx = items.value.findIndex(
        (i) =>
          (act.itemId && i.id === act.itemId) ||
          (act.ingredientId && i.ingredientId === act.ingredientId)
      )
      if (idx >= 0) {
        items.value.splice(idx, 1)
        changed += 1
      }
      continue
    }
    const existing = items.value.find(
      (i) =>
        (act.itemId && i.id === act.itemId) ||
        (act.ingredientId && i.ingredientId === act.ingredientId)
    )
    if (existing && Number.isFinite(targetWeight) && targetWeight > 0) {
      existing.weightG = Number(targetWeight.toFixed(2))
      affectedKeys.push(getItemClientKey(existing))
      changed += 1
    } else if (
      act.op === 'add' &&
      act.ingredientId &&
      Number.isFinite(targetWeight) &&
      targetWeight > 0
    ) {
      try {
        const res = await recipeDesignerApi.listIngredientOptions({
          search: act.name || undefined,
          type: act.ingredientType === 'FOOD' ? 'FOOD' : 'SUPPLEMENT',
          page: 1,
          pageSize: 50
        })
        const matchedOpt = (res.data ?? []).find((o) => o.id === act.ingredientId)
        const prof =
          matchedOpt?.nutritionProfiles.find((p) => p.nutritionFoodId === act.nutritionFoodId) ??
          matchedOpt?.nutritionProfiles.find((p) => p.isPrimary) ??
          matchedOpt?.nutritionProfiles[0]
        if (matchedOpt && prof) {
          const clientKey = generateItemClientKey()
          const isFood = matchedOpt.type === 'FOOD'
          const defaultTargets = isFood
            ? []
            : readDefaultSupplementTargets(
                (matchedOpt.properties ?? null) as { defaultSupplementTargets?: unknown } | null
              )
          const solverTargets = isFood
            ? []
            : (act.supplementTargets ?? [])
                .map((fp) => resolveSupplementTargetDefinition(fp))
                .filter((def): def is NonNullable<typeof def> => Boolean(def))
          const supplementTargets =
            solverTargets.length > 0 ? solverTargets : defaultTargets
          items.value.push({
            id: clientKey,
            clientKey,
            name: matchedOpt.name,
            ingredientId: matchedOpt.id,
            ingredientName: matchedOpt.name,
            ingredientType: matchedOpt.type,
            ingredient: {
              id: matchedOpt.id,
              name: matchedOpt.name,
              type: matchedOpt.type,
              unitDisplayLabel: matchedOpt.unitDisplayLabel ?? null,
              purchaseUnit: matchedOpt.purchaseUnit ?? null,
              properties: matchedOpt.properties ?? null
            },
            nutritionFoodId: prof.nutritionFoodId,
            nutritionFoodName: prof.name,
            nutritionProfileDisplayName: prof.name,
            nutritionFood: {
              id: prof.nutritionFoodId,
              name: prof.name,
              nameEn: prof.nameEn ?? null
            },
            profiles: matchedOpt.nutritionProfiles.map((p) => ({
              id: p.mappingId,
              nutritionFoodId: p.nutritionFoodId,
              name: p.name,
              preparationState: null,
              preparationStateLabel: null,
              dataSource: p.dataSource ?? null,
              isPrimary: Boolean(p.isPrimary)
            })),
            weightG: Number(targetWeight.toFixed(2)),
            includeInAssessment: true,
            ...(isFood ? {} : { supplementTargets })
          })
          affectedKeys.push(clientKey)
          addedNewItem = true
          changed += 1
        }
      } catch {
        // 单项查询失败跳过
      }
    }
  }
  if (changed > 0) {
    itemsRevision.value += 1
    commitHistory(items.value, { label: '应用补剂试算配比', affectedKeys })
    scheduleSync()
    if (addedNewItem) {
      const ok = await flushNow()
      if (ok) {
        await refreshInputsKeepingScroll()
      }
    }
    ElMessage.success(`已应用 ${changed} 项补剂试算调整（可用顶部「撤销」一键还原）`)
  } else {
    ElMessage.info('未产生可应用的原料变更')
  }
}

async function openWeightScalePrompt() {
  const currentTotal = includedTotalWeightG.value
  if (!Number.isFinite(currentTotal) || currentTotal <= 0) {
    ElMessage.warning('当前配方食材总重为 0，无法等比缩放')
    return
  }
  try {
    const { value } = await ElMessageBox.prompt(
      `当前参与评估的克重总计 ${Math.round(currentTotal)}g，请输入目标总克重（所有克重食材与克重补剂将等比例缩放，粒/片类补剂保持不变）：`,
      '等比缩放配方总重',
      {
        inputValue: '1000',
        inputPattern: /^[1-9]\d*(\.\d{1,2})?$/,
        inputErrorMessage: '请输入大于 0 的数字（克）',
        confirmButtonText: '确认缩放',
        cancelButtonText: '取消'
      }
    )
    const targetG = Number(value)
    if (!Number.isFinite(targetG) || targetG <= 0) return
    const factor = targetG / currentTotal
    const affectedKeys: string[] = []
    for (const item of items.value) {
      if (item.includeInAssessment === false || isNonGramMeasured(item)) continue
      const prev = Number(item.weightG ?? 0)
      if (!Number.isFinite(prev) || prev <= 0) continue
      const precision = isSupplementItem(item) ? 2 : 1
      item.weightG = Number((prev * factor).toFixed(precision))
      affectedKeys.push(getItemClientKey(item))
    }
    if (affectedKeys.length > 0) {
      itemsRevision.value += 1
      commitHistory(items.value, { label: `等比缩放至 ${targetG}g`, affectedKeys })
      scheduleSync()
      ElMessage.success(`已按比例缩放至约 ${targetG}g（可用「撤销」还原）`)
    }
  } catch {
    // 取消
  }
}

const draft = ref<DesignRecipeDraftDetail | null>(null)
/** 当前设计模式：路由带订单号，或系列本身标记为 ORDER，都算订单定制 */
const isOrderDesign = computed(
  () => Boolean(orderId.value) || draft.value?.series?.designMode === 'ORDER'
)
/**
 * 顶部「切换阶段」入口（2026-10-30）。
 *
 * 产品线：沿用「按阶段另开一份草稿」；订单定制：原地换这一份草稿的阶段，
 * 所以两种模式都要给入口。已交付的那一份不给换（要改只能走售后改稿重新打开）。
 */
const stageSwitchVisible = computed(
  () =>
    Boolean(draft.value) &&
    (!orderId.value ||
      (Boolean(designId.value) && currentOrderSlot.value?.status !== 'DELIVERED'))
)
const items = ref<DesignerItem[]>([])
/** 原料对象内部字段变更的修订号；watch 必须显式读它，否则改开关不会触发评估 */
const itemsRevision = ref(0)

/**
 * 补剂目标营养素弹窗上下文（2026-10-22）。
 *
 * add = 从原料库 / 智能添加进入，确认后才真正调用 addItem；
 * edit = 修改已有补剂项的目标，保存时调用 updateItem。
 */
interface SupplementTargetDialogState {
  mode: 'add' | 'edit'
  ingredientId?: string
  itemId?: string
  itemClientKey?: string
  option?: RecipeDesignerIngredientOption
  nutritionFoodId: string
  ingredientName: string
  nutritionFoodName: string
  profile: unknown
  initialTargets: SupplementTargetDefinition[]
  weightG: number
}
const supplementTargetDialog = ref<SupplementTargetDialogState | null>(null)
const supplementDialogSaving = ref(false)
const supplementTargetDialogVisible = computed({
  get: () => Boolean(supplementTargetDialog.value),
  set: (visible: boolean) => {
    if (!visible) supplementTargetDialog.value = null
  }
})
const nutritionFoodDetailCache = new Map<string, Promise<NutritionFoodDetail>>()

async function loadNutritionFoodDetail(
  nutritionFoodId: string
): Promise<NutritionFoodDetail> {
  const cached = nutritionFoodDetailCache.get(nutritionFoodId)
  if (cached) return cached

  const request = nutritionFoodApi.getDetail(nutritionFoodId).catch((error) => {
    nutritionFoodDetailCache.delete(nutritionFoodId)
    throw error
  })
  nutritionFoodDetailCache.set(nutritionFoodId, request)
  return request
}
const initialLoading = ref(true)

/* ---------- 五板块自定义布局 + 三档屏幕自适应（2026-12-29） ---------- */
const editorBodyRef = ref<HTMLElement | null>(null)
const itemsPaneRef = ref<HTMLElement | null>(null)
const layoutByTier = reactive<EditorLayoutStorageState>(loadEditorLayoutState())
const activeScreenTier = ref<LayoutScreenTier>(
  resolveScreenTier(estimateInitialCanvasWidth())
)
const activeLayout = computed(() => layoutByTier[activeScreenTier.value])
const isDockActive = computed(() => isAuxiliaryDockActive(activeLayout.value))
/** 仅针对 0 原料空白新草稿的会话级临时展开态（不写回 localStorage，切草稿自动清除） */
const ephemeralLibraryExpandedForDraftId = ref<string | null>(null)
const isEphemeralLibraryExpanded = computed(
  () =>
    !activeLayout.value.customized &&
    ephemeralLibraryExpandedForDraftId.value !== null &&
    ephemeralLibraryExpandedForDraftId.value === (draft.value?.id || currentDraftId.value)
)
const isLibraryCollapsed = computed(
  () => activeLayout.value.collapsed.library && !isEphemeralLibraryExpanded.value
)
const renderSlots = computed(() => buildRenderSlots(activeLayout.value))
const slotOrderMap = computed<Record<ResizableSlotId, number>>(() => {
  const map: Record<ResizableSlotId, number> = {
    library: 0,
    items: 2,
    dashboard: 4,
    assessment: 6,
    insight: 8,
    dock: 8
  }
  renderSlots.value.forEach((slot, idx) => {
    map[slot.id] = idx * 2
  })
  return map
})
const activeSplitters = computed(() => {
  const slots = renderSlots.value
  const list: Array<{
    key: string
    leftId: ResizableSlotId
    rightId: ResizableSlotId
    order: number
  }> = []
  const expandOpts = { ephemeralLibraryExpanded: isEphemeralLibraryExpanded.value }
  for (let i = 0; i < slots.length - 1; i++) {
    const left = slots[i]
    const right = slots[i + 1]
    if (!left || !right) continue
    if (
      isSlotExpanded(left, activeLayout.value, expandOpts) &&
      isSlotExpanded(right, activeLayout.value, expandOpts)
    ) {
      list.push({
        key: `${left.id}-${right.id}`,
        leftId: left.id,
        rightId: right.id,
        order: i * 2 + 1
      })
    }
  }
  return list
})
let stopPaneResize: (() => void) | null = null
let canvasResizeObserver: ResizeObserver | null = null

function syncScreenTierFromCanvas() {
  const measured = editorBodyRef.value?.getBoundingClientRect().width ?? 0
  const width = measured > 0 ? measured : estimateInitialCanvasWidth()
  if (width > 0) {
    activeScreenTier.value = resolveScreenTier(width)
  }
}

function persistCurrentTierLayout(tier: LayoutScreenTier = activeScreenTier.value) {
  saveSingleTierLayout(tier, layoutByTier[tier])
}

function handleLayoutStorageSync(event: StorageEvent) {
  if (event.key && event.key !== EDITOR_LAYOUT_STORAGE_KEY) return
  const latest = loadEditorLayoutState()
  layoutByTier.wide = latest.wide
  layoutByTier.laptop = latest.laptop
  layoutByTier.compact = latest.compact
}

function setPaneCollapsed(paneId: CollapsiblePaneId, collapsed: boolean) {
  if (paneId === 'library') {
    ephemeralLibraryExpandedForDraftId.value = null
  }
  activeLayout.value.collapsed[paneId] = collapsed
  activeLayout.value.customized = true
  persistCurrentTierLayout()
}

function setDockCollapsed(collapsed: boolean) {
  activeLayout.value.dockCollapsed = collapsed
  activeLayout.value.customized = true
  persistCurrentTierLayout()
}

function setActiveDockTab(tab: DockTabId) {
  activeLayout.value.activeDockTab = tab
  persistCurrentTierLayout()
}

function handleTogglePaneVisible(paneId: EditorPaneId, visible: boolean) {
  if (paneId === 'items') return
  if (paneId === 'library') {
    ephemeralLibraryExpandedForDraftId.value = null
  }
  activeLayout.value.visible[paneId] = visible
  if (visible) {
    activeLayout.value.collapsed[paneId] = false
    if (paneId === 'dashboard' || paneId === 'insight') {
      activeLayout.value.dockCollapsed = false
    }
  }
  activeLayout.value.customized = true
  persistCurrentTierLayout()
}

function handleMovePane(paneId: EditorPaneId, direction: -1 | 1) {
  activeLayout.value.order = movePaneInOrder(activeLayout.value.order, paneId, direction)
  activeLayout.value.customized = true
  persistCurrentTierLayout()
}

function handleReorderPane(draggedId: EditorPaneId, targetId: EditorPaneId) {
  activeLayout.value.order = reorderPaneInOrder(activeLayout.value.order, draggedId, targetId)
  activeLayout.value.customized = true
  persistCurrentTierLayout()
}

function handleToggleSubItem(subKey: 'gauge' | 'macro', visible: boolean) {
  if (subKey === 'gauge') {
    activeLayout.value.showGauge = visible
  } else {
    activeLayout.value.showMacro = visible
  }
  activeLayout.value.customized = true
  persistCurrentTierLayout()
}

function handleToggleDockTabs(enabled: boolean) {
  activeLayout.value.dockAuxiliaryTabs = enabled
  if (enabled) {
    activeLayout.value.dockCollapsed = false
    if (activeLayout.value.widths.dashboard < DOCK_MIN_WIDTH) {
      activeLayout.value.widths.dashboard = DOCK_MIN_WIDTH
    }
  } else {
    activeLayout.value.collapsed.dashboard = false
    activeLayout.value.collapsed.insight = false
  }
  activeLayout.value.customized = true
  persistCurrentTierLayout()
}

function handleApplyLayoutPreset(preset: LayoutPresetKey) {
  ephemeralLibraryExpandedForDraftId.value = null
  const next = createDefaultTierLayout(preset)
  next.customized = preset !== activeScreenTier.value
  layoutByTier[activeScreenTier.value] = next
  persistCurrentTierLayout()
}

function handleResetLayoutTier() {
  ephemeralLibraryExpandedForDraftId.value = null
  layoutByTier[activeScreenTier.value] = createDefaultTierLayout(activeScreenTier.value)
  persistCurrentTierLayout()
}

/**
 * 拖动任意相邻两栏之间的分界调整栏宽（适配任意自定义顺序）。
 * 拖动过程始终以「按下时的宽度 + 总位移」计算，不累加每一帧，避免误差越拖越大。
 */
function startAdjacentResize(
  leftSlot: ResizableSlotId,
  rightSlot: ResizableSlotId,
  event: PointerEvent
) {
  if (event.button !== 0) return
  event.preventDefault()
  stopPaneResize?.()
  const startX = event.clientX
  const tier = activeScreenTier.value
  const startWidths = { ...layoutByTier[tier].widths }
  if (leftSlot === 'dock' || rightSlot === 'dock') {
    startWidths.dashboard = Math.max(startWidths.dashboard, DOCK_MIN_WIDTH)
  }
  const itemsWidth = itemsPaneRef.value?.getBoundingClientRect().width ?? 0
  const previousCursor = document.body.style.cursor
  const previousUserSelect = document.body.style.userSelect
  const splitterEl = event.currentTarget as HTMLElement | null
  let moved = false
  try {
    splitterEl?.setPointerCapture(event.pointerId)
  } catch {
    // 个别浏览器/合成事件不支持捕获，退回普通监听
  }
  document.body.style.cursor = 'col-resize'
  document.body.style.userSelect = 'none'

  const handleMove = (moveEvent: PointerEvent) => {
    const dx = moveEvent.clientX - startX
    if (dx === 0) return
    moved = true
    layoutByTier[tier].widths = resizeAdjacentSlots(
      leftSlot,
      rightSlot,
      startWidths,
      dx,
      itemsWidth
    )
    layoutByTier[tier].customized = true
  }
  const finish = () => {
    try {
      splitterEl?.releasePointerCapture(event.pointerId)
    } catch {
      // 已经释放或浏览器不支持：忽略
    }
    document.body.style.cursor = previousCursor
    document.body.style.userSelect = previousUserSelect
    window.removeEventListener('pointermove', handleMove)
    window.removeEventListener('pointerup', finish)
    window.removeEventListener('pointercancel', finish)
    stopPaneResize = null
    if (moved) {
      persistCurrentTierLayout(tier)
    }
  }
  stopPaneResize = finish
  window.addEventListener('pointermove', handleMove)
  window.addEventListener('pointerup', finish)
  window.addEventListener('pointercancel', finish)
}

/** 双击分界：把这条分界两侧的固定栏恢复为当前屏幕档位的默认宽度 */
function resetAdjacentWidths(leftSlot: ResizableSlotId, rightSlot: ResizableSlotId) {
  const tier = activeScreenTier.value
  layoutByTier[tier].widths = resetAdjacentSlotWidths(
    leftSlot,
    rightSlot,
    layoutByTier[tier].widths,
    tier
  )
  persistCurrentTierLayout(tier)
}
/** 切换生命阶段中 */
const switchingStage = ref(false)

/** 合并命名模型：详情页显示系列名（草稿名自动跟随系列名） */
const seriesDisplayName = computed(() => {
  const seriesName = draft.value?.series?.name?.trim()
  return seriesName || draft.value?.name || '加载中…'
})

const renameDialogVisible = ref(false)
const renameForm = reactive({ name: '' })
const renaming = ref(false)

function openRenameDialog() {
  const current = seriesDisplayName.value === '加载中…' ? '' : seriesDisplayName.value
  // 临时名只是占位，清空让用户直接填正式名称
  renameForm.name = isTemporarySeriesName(current) ? '' : current
  renameDialogVisible.value = true
}

async function confirmRename() {
  const name = renameForm.name.trim()
  if (!name) {
    ElMessage.warning('请填写系列名称')
    return
  }
  if (/[|｜]/.test(name)) {
    ElMessage.warning('食谱名称不能包含竖线「|」，请改用纯食材精简命名（如：燕麦鳕鱼猪肉）')
    return
  }
  if (!draft.value?.seriesId) {
    ElMessage.error('该草稿不属于任何系列，无法改名')
    return
  }
  renaming.value = true
  try {
    const updatedSeries = await recipeDesignerApi.renameSeries(draft.value.seriesId, {
      name,
      ...(draft.value.series?.updatedAt
        ? { expectedUpdatedAt: String(draft.value.series.updatedAt) }
        : {})
    })
    clearFreshCreatedSeries(draft.value.seriesId)
    if (draft.value.series) {
      draft.value.series.name = name
      if ((updatedSeries as any)?.updatedAt) {
        ;(draft.value.series as any).updatedAt = (updatedSeries as any).updatedAt
      }
    }
    draft.value.name = name
    renameDialogVisible.value = false
    ElMessage.success('系列名称已更新，旗下所有配方同步生效')
  } catch (error) {
    // 已上线 / 有发布草稿的产品线会被后端拦下，直接展示原因（去发布抽屉改名）
    ElMessage.error(getApiErrorMessage(error, '改名失败，请重试'))
  } finally {
    renaming.value = false
  }
}

const {
  loadInputs,
  refreshInputs,
  loadingInputs: assessmentLoading,
  inputsError,
  assessment,
  assessing,
  assessError,
  schedule: scheduleAssessment,
  compute: computeAssessment,
  loadContributors: loadContributorsFromApi,
  dispose: disposeAssessment
} = useRecipeDesignerAssessment()
const {
  canUndo,
  canRedo,
  undoCount,
  redoCount,
  undoLabel,
  redoLabel,
  reset: resetHistory,
  commit: commitHistory,
  undo: stepUndo,
  redo: stepRedo,
  rollbackLastCommit,
  applyServerIdMap
} = useRecipeDesignerHistory()


const {
  saveStatus,
  saveError,
  willAutoRetry,
  reset: resetSync,
  markSynced,
  discardPending,
  reconcileAfterRollback,
  scheduleSync,
  flushNow,
  hasPending
} = useDraftItemsSync({
  getDraftId: () => draft.value?.id || currentDraftId.value,
  getItems: () => items.value,
  onSynced(result, { isLatest }) {
    const enrichedById = new Map(
      (result.items ?? []).map((item) => [item.id, item])
    )
    applyServerIdMap(result.idMap, enrichedById)

    // 按 idMap(clientKey -> serverId) 静默回填服务端主键；
    // 仅在有实际可见字段/元数据补齐时才更新行对象，避免普通改克数保存后多触发一次冗余评估。
    for (const localItem of items.value) {
      const key = getItemClientKey(localItem)
      const mappedId = result.idMap[key]
      const nextId = mappedId || localItem.id
      if (nextId !== localItem.id) {
        localItem.id = nextId
      }
      const enriched = enrichedById.get(nextId)
      if (!enriched) continue

      if (!localItem.profiles && enriched.profiles) {
        localItem.profiles = enriched.profiles
      }
      if (!localItem.profileMemorySource && enriched.profileMemorySource) {
        localItem.profileMemorySource = enriched.profileMemorySource
      }
      if (!localItem.ingredient && enriched.ingredient) {
        localItem.ingredient = enriched.ingredient
      }
      if (!isLatest) continue

      if (enriched.profiles) {
        localItem.profiles = enriched.profiles
      }
      if (enriched.profileMemorySource) {
        localItem.profileMemorySource = enriched.profileMemorySource
      }
      if (enriched.ingredient) {
        localItem.ingredient = enriched.ingredient
      }
      const sameFood = localItem.nutritionFoodId === enriched.nutritionFoodId
      if (sameFood && enriched.nutritionFood) {
        localItem.nutritionFood = enriched.nutritionFood
      }
      // 新增食材 / 切换生熟档案后，服务端会自动从历史带出预处理文案，必须回显到本地
      if (
        sameFood &&
        localItem.preparationMethod === undefined &&
        enriched.preparationMethod != null
      ) {
        localItem.preparationMethod = enriched.preparationMethod
        localItem.preparationMethodLabel =
          enriched.preparationMethodLabel ?? enriched.preparationMethod
      } else if (localItem.preparationMethod === enriched.preparationMethod) {
        localItem.preparationMethodLabel =
          enriched.preparationMethodLabel ?? localItem.preparationMethodLabel
      }
      if (enriched.nutrientTargetKey !== undefined) {
        localItem.nutrientTargetKey = enriched.nutrientTargetKey
      }
      if (enriched.nutrientTargetValue !== undefined) {
        localItem.nutrientTargetValue = enriched.nutrientTargetValue
      }
      if (enriched.supplementTargets !== undefined) {
        localItem.supplementTargets = enriched.supplementTargets
      }
      if (enriched.supplementAlternatives !== undefined) {
        localItem.supplementAlternatives = enriched.supplementAlternatives
      }
    }

    if (draft.value) {
      draft.value.contentRevision = result.contentRevision
      draft.value.ingredientsRevision = result.ingredientsRevision
    }
  },
  onConflict(info) {
    void handleSyncConflict(info)
  },
  onRejected(message) {
    ElMessage.error(message)
  }
})

async function loadAssessmentContributors(nutrientKey: string) {
  if (!draft.value) return []
  return loadContributorsFromApi(
    draft.value.fediafDogScenario,
    draft.value.id,
    items.value,
    nutrientKey
  )
}

/**
 * 营养评估（2026-10-16 批次 5.3 改成**后端算**）
 *
 * 此前是一个**同步 computed**：每次 items 变就当场算一遍。
 * 现在改成防抖请求后端（见 `useRecipeDesignerAssessment` 的文件头：
 * 400ms 防抖 + 保留上次结果 + 只认最后一次响应）。
 *
 * ⚠️ 监听的是 `items` 的**引用**而不是深度 —— 这个页面里 items
 * 每次都是整体替换（`items.value = next`），所以引用变化就够了。
 * 真去做深度监听反而会在批量操作时触发很多次。
 */
watch(
  () => [draft.value?.id, draft.value?.fediafDogScenario, items.value, itemsRevision.value] as const,
  ([draftId, scenario]) => {
    if (!draftId || !scenario) return
    scheduleAssessment(scenario, draftId, items.value)
  }
)

/**
 * 评估输入加载完成后再算一次。
 *
 * 首次进入编辑器时营养档案是异步到达的 —— 不补这一下，
 * 第一次评估会拿着空档案去算，面板整片显示"缺数据"，
 * 要等用户碰一下原料才恢复。
 */
watch(assessmentLoading, (loading) => {
  if (loading) return
  if (!draft.value?.fediafDogScenario) return
  void computeAssessment(
    draft.value.fediafDogScenario,
    draft.value.id,
    items.value
  )
})

/** 离开页面时清掉待执行的防抖任务（免得对着已销毁的组件写状态） */
onBeforeUnmount(() => {
  disposeAssessment()
})

// ---------- 营养评估面板的滚动位置 ----------
// 列表内部 .entry-list 由 AssessmentPanel 自己持有，这里只负责在刷新评估输入前
// 通知它「保住当前滚动位置」：添加/删除原料后评估会重算，面板内容重排会把列表顶回顶部，
// 而用户此刻正停在刚补齐的那一项营养素上。
const assessmentPanelRef = ref<InstanceType<typeof AssessmentPanel> | null>(null)

/** 添加/删除原料后刷新评估输入，并保持营养评估列表的滚动位置不跳回顶部 */
async function refreshInputsKeepingScroll() {
  if (!draft.value) return
  assessmentPanelRef.value?.preserveScrollOnNextAssessmentUpdate()
  await refreshInputs(draft.value.id)
  /**
   * 刷新完立刻重算 —— 新原料的营养档案刚到，
   * 不补这一下面板要等下一次编辑才更新。
   */
  if (draft.value.fediafDogScenario) {
    void computeAssessment(
      draft.value.fediafDogScenario,
      draft.value.id,
      items.value
    )
  }
}

const dogInsightRef = ref<InstanceType<typeof DogInsightPanel> | null>(null)
const catalogInsightRef = ref<InstanceType<typeof CatalogSeriesInsightPanel> | null>(null)
const seriesReleaseDrawerVisible = ref(false)

async function handleClinicalPlanUpdated() {
  freshSeriesTouched.value = true
  const targetId = draft.value?.id || currentDraftId.value
  if (!targetId) return
  if (hasPending()) {
    const flushed = await flushNow()
    if (!flushed) {
      ElMessage.warning('当前原料改动尚未保存成功，请先保存后再刷新特殊营养目标')
      return
    }
  }
  await loadDraft(targetId)
}

const referenceDogId = ref<string | null>(null)

/**
 * 上线检查抽屉：产品线与本单设计共用同一套后端门槛。
 * 打开前先把待保存修改落盘，避免检查读到上一次保存的版本。
 */
const launchReadinessVisible = ref(false)
const launchCheckOpening = ref(false)
/**
 * 旧版纯文本制作步骤（如果有）。
 * 设计草稿接口当前不返回该字段；没有时传空串，编辑器不显示旧版提示，
 * 也不会把旧文本自动转换为结构化步骤。
 */
const legacyProductionStepsText = computed(() => {
  const legacy = (
    draft.value as
      | (DesignRecipeDraftDetail & { productionSteps?: unknown })
      | null
  )?.productionSteps
  return typeof legacy === 'string' ? legacy.trim() : ''
})

function syncReferenceDog() {
  referenceDogId.value = draft.value?.series?.referenceDogId ?? null
}

/**
 * 计入评估的原料总重（与评估、重量百分比一致）。
 *
 * 2026-10-14：改为排除"按非克单位计量"的补剂（粒 / 片 / 平勺 等）。
 * 它们的 weightG 存的是粒数/片数，不是克重，与食材的克数相加没有意义 ——
 * 实测一道菜里 9.7 粒鱼油胶囊会让总重凭空多出 9.7，而它实际只有几克。
 * 按克计量的补剂（如碳酸钙粉、营养酵母粉）仍然计入。
 */
const includedTotalWeightG = computed(() =>
  items.value
    .filter((item) => item.includeInAssessment !== false)
    .filter((item) => !isNonGramMeasured(item))
    .reduce((sum, item) => sum + Number(item.weightG ?? 0), 0)
)

const includedTotalWeightText = computed(() => {
  const total = includedTotalWeightG.value
  if (total >= 1000) return `${(total / 1000).toFixed(2)}kg`
  return `${Math.round(total)}g`
})

/**
 * 标题里的原料计数（2026-10-29）：总数之外，再拆出食材 / 补剂各多少种。
 * 补剂判定沿用 isSupplementItem，与每行的类型标签保持一致。
 */
const foodItemCount = computed(() => items.value.filter((item) => !isSupplementItem(item)).length)
const supplementItemCount = computed(() => items.value.length - foodItemCount.value)

// ---------- 明细列表显示 ----------

function itemTypeLabel(item: DesignerItem): string {
  return isSupplementItem(item) ? '补剂' : '食材'
}

function itemTypeTagClass(item: DesignerItem): string {
  return isSupplementItem(item) ? 'supplement' : 'food'
}

/** 标准原料名称（与小程序一致） */
function itemDisplayName(item: DesignerItem): string {
  return (
    itemIngredientName(item) ||
    item.name ||
    item.nutritionFoodName ||
    item.nutritionFood?.name ||
    '未命名原料'
  )
}

/** 营养档案名称（与小程序一致） */
function itemProfileName(item: DesignerItem): string {
  return (
    item.nutritionFood?.displayNameZh ||
    item.nutritionProfileDisplayName ||
    item.nutritionFoodName ||
    item.nutritionFood?.name ||
    '未选择营养档案'
  )
}

/** 部位 / 状态 / 预处理文案（后端已把字典 ID 解析成中文） */
function itemPreparationText(item: DesignerItem): string {
  return String(item.preparationMethodLabel || item.preparationMethod || '').trim()
}

/** 部位 / 状态 / 预处理的称重口径与所选营养档案不一致时给出提示 */
function itemPreparationHint(item: DesignerItem): string | null {
  if (isSupplementItem(item)) return null
  const text = itemPreparationText(item)
  if (!text) {
    return '该原料 + 营养档案还没有预处理记录，请补充'
  }
  return preparationBasisMismatchHint(
    text,
    item.nutritionFood?.preparationState ?? null
  )
}

/** 重量百分比：仅食材（非补剂）且计入评估、总重大于 0 时显示 */
function shouldShowWeightRatio(item: DesignerItem): boolean {
  if (isSupplementItem(item)) return false
  if (item.includeInAssessment === false) return false
  const weight = Number(item.weightG ?? 0)
  return includedTotalWeightG.value > 0 && weight > 0
}

function weightRatioLabel(item: DesignerItem): string {
  const percent = (Number(item.weightG ?? 0) / includedTotalWeightG.value) * 100
  const rounded = Math.round(percent * 10) / 10
  return `${Number.isInteger(rounded) ? rounded : rounded.toFixed(1)}%`
}

const saveStatusText = computed(() => {
  switch (saveStatus.value) {
    case 'pending':
      return '待保存'
    case 'saving':
      return '保存中…'
    case 'conflict':
      return '配方已被更新，存在冲突'
    case 'error':
      return willAutoRetry.value ? '保存失败，自动重试中' : '保存失败'
    default:
      return '已保存'
  }
})

const isMacPlatform =
  typeof navigator !== 'undefined' &&
  /mac|iphone|ipad|ipod/i.test(navigator.platform || navigator.userAgent || '')

const undoTooltip = computed(() => {
  if (!canUndo.value) return '暂无可撤销操作'
  const shortcut = isMacPlatform ? '⌘Z' : 'Ctrl+Z'
  return undoLabel.value
    ? `撤销：${undoLabel.value}（${shortcut}）`
    : `撤销（${shortcut}）`
})

const redoTooltip = computed(() => {
  if (!canRedo.value) return '暂无可重做操作'
  const shortcut = isMacPlatform ? '⇧⌘Z' : 'Ctrl+Y'
  return redoLabel.value
    ? `重做：${redoLabel.value}（${shortcut}）`
    : `重做（${shortcut}）`
})

const stageLabel = computed(() => {
  const stage = draft.value?.seriesLifeStage || ''
  return SERIES_LIFE_STAGE_LABELS[stage] ?? stage
})

// ---------- 撤销 / 重做（整表快照 + 视觉反馈） ----------
const highlightedKeys = ref<Set<string>>(new Set())
let highlightTimer: ReturnType<typeof setTimeout> | null = null

// 系列生命阶段草稿且已有正式发布版本时，允许一键恢复正式版本（全新未发布草稿不显示）
const canRevert = computed(() => {
  const detail = draft.value
  if (!detail?.seriesId || !detail.seriesLifeStage) return false
  return String(detail.status || '').toUpperCase() !== 'PUBLISHED'
})
const canRevertOfficial = computed(() => {
  const detail = draft.value
  if (!canRevert.value || !detail) return false
  return Boolean(
    detail.publishedRecipeId ||
      (detail.series as any)?.businessStatus === 'PUBLIC'
  )
})
const reverting = ref(false)

function formatWeightShort(item: DesignerItem, overrideWeight?: number): string {
  const value = Number(overrideWeight ?? item.weightG ?? 0)
  const rounded = Math.round(value * 100) / 100
  return `${rounded}${itemUnitLabel(item)}`
}

function blurActiveEditorInput() {
  if (typeof document === 'undefined') return
  const active = document.activeElement as HTMLElement | null
  if (!active || active === document.body) return
  const tag = active.tagName?.toUpperCase()
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
    active.blur()
  }
}

function flashAffectedRows(keys: string[]) {
  if (highlightTimer) {
    clearTimeout(highlightTimer)
    highlightTimer = null
  }
  const validKeys = keys.filter(Boolean)
  if (validKeys.length === 0) {
    highlightedKeys.value = new Set()
    return
  }
  highlightedKeys.value = new Set(validKeys)
  void nextTick(() => {
    const firstKey = validKeys[0]
    if (!firstKey || !itemsPaneRef.value) return
    const rowEl = itemsPaneRef.value.querySelector<HTMLElement>(
      `[data-client-key="${CSS.escape(firstKey)}"]`
    )
    rowEl?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
  })
  highlightTimer = setTimeout(() => {
    highlightedKeys.value = new Set()
    highlightTimer = null
  }, 1200)
}

function applyHistoryTravel(
  travel: { items: DesignerItem[]; label: string; affectedKeys: string[] },
  prefix: '已撤销' | '已重做'
) {
  items.value = travel.items
  itemsRevision.value += 1
  scheduleSync()
  ElMessage.info({
    message: `${prefix}：${travel.label}`,
    grouping: true,
    duration: 1800
  })
  flashAffectedRows(travel.affectedKeys)
}

function undo() {
  blurActiveEditorInput()
  const travel = stepUndo()
  if (!travel) return
  applyHistoryTravel(travel, '已撤销')
}

function redo() {
  blurActiveEditorInput()
  const travel = stepRedo()
  if (!travel) return
  applyHistoryTravel(travel, '已重做')
}

async function retryManualSave() {
  const ok = await flushNow({ forceRetry: true })
  if (ok) {
    ElMessage.success('已重新保存成功')
  }
}

function attachClientKeysPreservingExisting(
  incomingItems: DesignerItem[],
  previousItems: DesignerItem[]
): DesignerItem[] {
  const prevKeyById = new Map(
    previousItems.map((item) => [item.id, getItemClientKey(item)])
  )
  return incomingItems.map((item) =>
    attachItemClientKey(item, prevKeyById.get(item.id))
  )
}

async function reloadExternalItemsAsSnapshot(label: string) {
  const id = draft.value?.id || currentDraftId.value
  if (!id) return
  const detail = await recipeDesignerApi.getDraft(id)
  const prevKeys = new Set(items.value.map((item) => getItemClientKey(item)))
  const nextItems = attachClientKeysPreservingExisting(
    detail.items ?? [],
    items.value
  )
  const affectedKeys = nextItems
    .map((item) => getItemClientKey(item))
    .filter((key) => !prevKeys.has(key))

  draft.value = detail
  syncReferenceDog()
  items.value = nextItems
  itemsRevision.value += 1
  markSynced(detail.ingredientsRevision, nextItems)
  commitHistory(nextItems, {
    label,
    affectedKeys:
      affectedKeys.length > 0
        ? affectedKeys
        : nextItems.slice(0, 1).map((item) => getItemClientKey(item))
  })
  await loadInputs(detail.id, detail.fediafDogScenario, nextItems)
}

const {
  externalUpdateBannerVisible,
  externalUpdateBannerText,
  manualRefreshing,
  handleVisibilityOrFocus,
  handleManualRefresh,
  resolveConflictByReload,
  handleSyncConflict
} = useEditorExternalSync({
  draft,
  currentDraftId,
  initialLoading,
  saveStatus,
  hasPending,
  discardPending,
  flushNow,
  loadDraft,
  reloadExternalItemsAsSnapshot,
  onAfterManualRefresh: () => {
    if (orderId.value) {
      void loadOrderDesignWorkspace()
    }
    void catalogInsightRef.value?.refresh?.()
  }
})

function handleTopStageDropdownCommand(command: string) {
  if (!isOrderDesign.value) {
    void handleSwitchStageByLifeStage(command)
    return
  }
  void handleSwitchStage(command as FediafDogScenario)
}

function isSupplementItem(item: DesignerItem): boolean {
  return isSupplementDesignerItem(item)
}

function isSupplementOption(option: RecipeDesignerIngredientOption): boolean {
  return String(option.type || '').trim().toUpperCase() === 'SUPPLEMENT'
}

// ---------- 原料预处理（2026-10-22） ----------

/**
 * 修改原料「部位 / 状态 / 预处理」：只保存自由文本。
 * 字典只用于老数据展示兜底，不再把文字反查成字典 id。
 */
async function onSwitchNutritionProfile(item: DesignerItem, nextNutritionFoodId: string) {
  if (!draft.value || !nextNutritionFoodId || nextNutritionFoodId === item.nutritionFoodId) {
    return
  }
  const clientKey = getItemClientKey(item)
  const targetProfile = item.profiles?.find(
    (profile) => profile.nutritionFoodId === nextNutritionFoodId
  )
  item.nutritionFoodId = nextNutritionFoodId
  // 切换生/熟档案时清空旧档案预处理，让后端按新档案自动带出历史文案，避免把旧生熟文案写进新档案历史
  item.preparationMethod = undefined
  item.preparationMethodLabel = null
  if (targetProfile) {
    item.nutritionFoodName = targetProfile.name
    item.nutritionProfileDisplayName = targetProfile.name
    item.nutritionFood = {
      ...(item.nutritionFood ?? {}),
      id: targetProfile.nutritionFoodId,
      name: targetProfile.name,
      displayNameZh: targetProfile.name,
      preparationState: targetProfile.preparationState
    }
  }
  items.value = [...items.value]
  itemsRevision.value += 1
  commitHistory(items.value, {
    label: `切换 ${itemDisplayName(item)} 营养档案`,
    affectedKeys: [clientKey]
  })
  scheduleSync()
  const ok = await flushNow()
  if (!ok) {
    if (saveStatus.value !== 'conflict') {
      const rolledBack = rollbackLastCommit()
      if (rolledBack) {
        items.value = rolledBack
        itemsRevision.value += 1
      }
      reconcileAfterRollback()
    }
    return
  }
  await refreshInputsKeepingScroll()
  ElMessage.success('已切换生/熟营养档案')
}

function formatProfileOptionLabel(profile: NonNullable<DesignerItem['profiles']>[number]): string {
  const name = String(profile.name ?? '').trim()
  const state = profile.preparationStateLabel?.trim()
  if (!state) return name
  if (
    name.includes(`（${state}）`) ||
    name.includes(`(${state})`) ||
    name.endsWith(` ${state}`) ||
    (state === '生' && /[（(][^）)]*生[^）)]*[）)]/.test(name)) ||
    (state === '熟' && /[（(][^）)]*(熟|煮|蒸|烤|炒)[^）)]*[）)]/.test(name))
  ) {
    return name
  }
  return `${name}（${state}）`
}

function onPreparationMethodChange(
  item: DesignerItem,
  value: string | null | undefined
) {
  const nextMethod = String(value ?? '').trim() || null
  const currentMethod = String(item.preparationMethod ?? '').trim() || null
  if (nextMethod === currentMethod) return

  const clientKey = getItemClientKey(item)
  item.preparationMethod = nextMethod ?? undefined
  item.preparationMethodLabel = nextMethod
  itemsRevision.value += 1
  commitHistory(items.value, {
    label: `修改 ${itemDisplayName(item)} 预处理方式`,
    affectedKeys: [clientKey]
  })
  scheduleSync()
}

// ---------- 补剂目标营养素与添加浓度（2026-10-22） ----------

interface SupplementTargetView extends SupplementTargetDefinition {
  valuePerKg: number | null
  text: string
}

function buildStoredSupplementTargets(
  definitions: SupplementTargetDefinition[]
): DesignerSupplementTarget[] {
  return definitions.map((definition) => ({
    fieldPath: definition.fieldPath,
    label: definition.label,
    unit: definition.unit,
    nutrientTargetKey: definition.fieldPath.startsWith('custom:')
      ? definition.fieldPath
      : definition.fieldPath.slice(definition.fieldPath.lastIndexOf('.') + 1) ||
        null,
    targetValuePerKg: null
  }))
}

/**
 * 明细行展示：目标营养素标签 + 当前配方的实际添加浓度（每 kg）。
 * 浓度按当前评估总重量实时计算，用量 / 总重 / 目标变化后自动重算。
 */
function itemSupplementTargetViews(item: DesignerItem): SupplementTargetView[] {
  const definitions = normalizeSupplementTargetDefinitions(
    item.supplementTargets
  )

  // 历史数据兼容：只有旧版单目标字段时也展示出来，避免看起来像「没有目标」。
  if (definitions.length === 0 && item.nutrientTargetKey) {
    const legacyFieldPath = resolveSupplementTargetFieldPath(
      item.nutrientTargetKey
    )
    const legacyDefinition = legacyFieldPath
      ? resolveSupplementTargetDefinition(legacyFieldPath)
      : null
    if (legacyDefinition) definitions.push(legacyDefinition)
  }

  // 补剂每公斤添加浓度分母严格对齐正式报告与车间制作单：按纯食材总重（不含补剂）计算，全补剂时回落总重
  const pureFoodWeightG = items.value.reduce((sum, entry) => {
    if (entry.includeInAssessment === false || isSupplementItem(entry)) return sum
    const weight = Number(entry.weightG ?? 0)
    return Number.isFinite(weight) && weight > 0 ? sum + weight : sum
  }, 0)
  const concentrationBasisWeightG =
    pureFoodWeightG > 0 ? pureFoodWeightG : (assessment.value?.totalWeightG ?? null)
  return definitions.map((definition) => {
    const valuePerKg =
      item.includeInAssessment === false
        ? null
        : computeSupplementTargetConcentration(
            item.nutritionFood?.nutritionData,
            definition.fieldPath,
            Number(item.weightG ?? 0),
            concentrationBasisWeightG
          )
    return {
      ...definition,
      valuePerKg,
      text: formatSupplementTargetConcentration(definition, valuePerKg)
    }
  })
}

async function openSupplementTargetEditor(item: DesignerItem) {
  const nutritionFoodId = String(item.nutritionFoodId ?? '').trim()
  if (!nutritionFoodId) {
    ElMessage.warning('该补剂缺少营养档案，无法修改目标营养素')
    return
  }

  let profile = item.nutritionFood?.nutritionData ?? null
  let nutritionFoodName =
    item.nutritionFood?.name || item.nutritionFoodName || ''

  if (!profile) {
    try {
      const detail = await loadNutritionFoodDetail(nutritionFoodId)
      profile = detail.nutritionData
      nutritionFoodName = detail.name || nutritionFoodName
    } catch {
      return
    }
  }

  const currentTargets = normalizeSupplementTargetDefinitions(
    item.supplementTargets
  )
  if (currentTargets.length === 0 && item.nutrientTargetKey) {
    const legacyFieldPath = resolveSupplementTargetFieldPath(
      item.nutrientTargetKey
    )
    const legacyDefinition = legacyFieldPath
      ? resolveSupplementTargetDefinition(legacyFieldPath)
      : null
    if (legacyDefinition) currentTargets.push(legacyDefinition)
  }

  supplementTargetDialog.value = {
    mode: 'edit',
    itemId: item.id,
    itemClientKey: getItemClientKey(item),
    nutritionFoodId,
    ingredientName: itemDisplayName(item),
    nutritionFoodName,
    profile,
    initialTargets: currentTargets,
    weightG: Number(item.weightG ?? 0)
  }
}

/**
 * 添加补剂前先解析默认目标 / 智能添加目标，再打开目标选择弹窗。
 * 没有任何目标时不允许调用 addItem —— 后端也会 400，这里提前拦住。
 */
async function openSupplementTargetAddDialog(
  option: RecipeDesignerIngredientOption,
  profile: IngredientNutritionProfileOption,
  weightG: number,
  nutrientKey?: string
) {
  let detail: NutritionFoodDetail
  try {
    detail = await loadNutritionFoodDetail(profile.nutritionFoodId)
  } catch {
    return
  }

  const initialTargets = readDefaultSupplementTargets(detail)
  const smartFieldPath = resolveSupplementTargetFieldPath(nutrientKey)
  if (smartFieldPath) {
    const definition = resolveSupplementTargetDefinition(smartFieldPath)
    if (definition) {
      const available = listSupplementTargetFieldCandidates(detail.nutritionData)
      if (available.some((candidate) => candidate.fieldPath === definition.fieldPath)) {
        if (!initialTargets.some((target) => target.fieldPath === definition.fieldPath)) {
          initialTargets.push(definition)
        }
      } else if (!smartFieldPath.startsWith('derived.')) {
        // 派生字段只用于兼容历史目标，不再作为新目标候选；派生类评估指标
        // 不强行预选，交给营养师在独立字段里选择。
        ElMessage.warning(
          `「${definition.label}」在「${detail.name}」营养档案中为空或为 0，请改选其他目标营养素`
        )
      }
    }
  }

  supplementTargetDialog.value = {
    mode: 'add',
    ingredientId: option.id,
    option,
    nutritionFoodId: profile.nutritionFoodId,
    ingredientName: option.name,
    nutritionFoodName: detail.name,
    profile: detail.nutritionData,
    initialTargets,
    weightG
  }
}

async function confirmSupplementTargets(
  targets: SupplementTargetDefinition[]
) {
  const dialogState = supplementTargetDialog.value
  if (!dialogState || !draft.value) return
  if (targets.length === 0) {
    ElMessage.warning('补剂至少需要选择一个目标营养素')
    return
  }

  const storedTargets = buildStoredSupplementTargets(targets)

  supplementDialogSaving.value = true
  try {
    if (dialogState.mode === 'add') {
      if (!dialogState.ingredientId) {
        ElMessage.error('缺少原料信息，无法添加补剂')
        return
      }
      const clientKey = generateItemClientKey()
      const opt = dialogState.option
      const newItem: DesignerItem = {
        id: clientKey,
        clientKey,
        name: dialogState.ingredientName,
        ingredientId: dialogState.ingredientId,
        ingredientName: dialogState.ingredientName,
        ingredientType: 'SUPPLEMENT',
        ingredient: {
          id: dialogState.ingredientId,
          name: dialogState.ingredientName,
          type: 'SUPPLEMENT',
          unitDisplayLabel: opt?.unitDisplayLabel ?? null,
          purchaseUnit: opt?.purchaseUnit ?? null,
          properties: opt?.properties ?? null
        },
        nutritionFoodId: dialogState.nutritionFoodId,
        nutritionFoodName: dialogState.nutritionFoodName,
        nutritionFood: {
          id: dialogState.nutritionFoodId,
          name: dialogState.nutritionFoodName,
          nutritionData: dialogState.profile
        },
        weightG: dialogState.weightG,
        includeInAssessment: true,
        supplementTargets: storedTargets
      }
      items.value = [...items.value, newItem]
      itemsRevision.value += 1
      commitHistory(items.value, {
        label: `添加 ${dialogState.ingredientName} ${formatWeightShort(newItem)}`,
        affectedKeys: [clientKey]
      })
      scheduleSync()
      const ok = await flushNow()
      if (!ok) {
        if (saveStatus.value === 'conflict') {
          supplementTargetDialog.value = null
          return
        }
        const rolledBack = rollbackLastCommit()
        if (rolledBack) {
          items.value = rolledBack
          itemsRevision.value += 1
        }
        reconcileAfterRollback()
        return
      }
      supplementTargetDialog.value = null
      await refreshInputsKeepingScroll()
    } else {
      const targetKey = dialogState.itemClientKey || dialogState.itemId
      if (!targetKey) {
        ElMessage.error('缺少补剂明细，无法保存目标')
        return
      }
      const item = items.value.find(
        (candidate) =>
          getItemClientKey(candidate) === targetKey ||
          candidate.id === dialogState.itemId
      )
      if (!item) {
        ElMessage.error('找不到对应补剂明细，无法保存目标')
        return
      }
      const itemClientKey = getItemClientKey(item)
      item.supplementTargets = storedTargets
      item.nutrientTargetKey = storedTargets[0]?.nutrientTargetKey ?? null
      item.nutrientTargetValue = null
      item.nutritionFood = {
        ...(item.nutritionFood ?? {}),
        nutritionData: dialogState.profile
      }
      items.value = [...items.value]
      itemsRevision.value += 1
      commitHistory(items.value, {
        label: `修改 ${itemDisplayName(item)} 补剂目标`,
        affectedKeys: [itemClientKey]
      })
      scheduleSync()
      const ok = await flushNow()
      if (!ok) {
        if (saveStatus.value === 'conflict') {
          supplementTargetDialog.value = null
          return
        }
        const rolledBack = rollbackLastCommit()
        if (rolledBack) {
          items.value = rolledBack
          itemsRevision.value += 1
        }
        reconcileAfterRollback()
        return
      }
      supplementTargetDialog.value = null
      ElMessage.success('补剂目标营养素已更新')
    }
  } catch (error) {
    ElMessage.error(
      error instanceof Error && error.message
        ? error.message
        : '补剂目标保存失败，请重试'
    )
  } finally {
    supplementDialogSaving.value = false
  }
}

/** 明细行单位：食材统一为克；补剂按其规格单位显示（如 粒/片/胶囊/毫升），无规格时兜底克 */
function readIngredientUnit(source: any): string {
  // 2026-10-14：与导出报告 publishReport.ts 的 readIngredientDisplayUnit 对齐。
  // 原实现只读 unitDisplayLabel / properties.display_unit / purchaseUnit 三处，
  // 比报告少读 properties.servingUnitLabel、properties.amountUnitLabel、
  // properties.purchaseUnit、displayUnit、unit —— 导致同一份补剂
  // 在编辑页显示成「g」、在导出报告里显示成「粒」。
  const props = (source?.properties ?? null) as Record<string, unknown> | null
  const pick = (...vals: unknown[]) =>
    vals.map((v) => String(v ?? '').trim()).find((v) => v.length > 0) || ''
  return pick(
    source?.unitDisplayLabel,
    source?.displayUnit,
    source?.display_unit,
    props?.['unitDisplayLabel'],
    props?.['displayUnit'],
    props?.['display_unit'],
    props?.['servingUnitLabel'],
    source?.purchaseUnit,
    props?.['purchaseUnit'],
    source?.unit,
    props?.['amountUnitLabel'],
  )
}

function itemUnitLabel(item: DesignerItem): string {
  if (!isSupplementItem(item)) return 'g'
  return readIngredientUnit(item.ingredient ?? itemMappingIngredient(item)?.ingredient) || 'g'
}

/**
 * 该原料是否按"非克单位"计量（如 粒 / 片 / 平勺）。
 *
 * 2026-10-14 新增：用于把这类补剂排除出「总重」。
 * 原因：weightG 对它们存的是"粒数/片数"而不是克重，直接与食材的克数相加没有意义
 * （实测一道菜里 9.7 粒鱼油胶囊会让总重凭空多出 9.7）。
 */
function isNonGramMeasured(item: DesignerItem): boolean {
  if (!isSupplementItem(item)) return false
  const unit = readIngredientUnit(
    item.ingredient ?? itemMappingIngredient(item)?.ingredient
  ).toLowerCase()
  return unit !== '' && unit !== 'g' && unit !== '克' && unit !== 'ml' && unit !== '毫升'
}

let loadDraftSeq = 0

async function loadDraft(targetDraftId?: string) {
  const reqSeq = ++loadDraftSeq
  initialLoading.value = true
  const id = targetDraftId ?? draftId.value
  try {
    let detail = await recipeDesignerApi.getDraft(id)
    if (reqSeq !== loadDraftSeq) return
    // 已发布正式草稿不可直接编辑：自动创建可编辑修订版并跳转（只读查看已交付配方时除外）
    if (
      String(detail.status || '').toUpperCase() === 'PUBLISHED' &&
      !isReadOnlyPreview.value
    ) {
      try {
        const revision = (await recipeDesignerApi.createRevisionDraft(
          detail.id
        )) as unknown as DesignRecipeDraftDetail
        if (reqSeq !== loadDraftSeq) return
        const revisionId = revision?.id ?? detail.id
        if (revision?.id && revision.id !== detail.id) {
          ElMessage.info('已创建可编辑修订版本')
          currentDraftId.value = revision.id
          router.replace({
            path: `/recipe-designer/series/${detail.seriesId ?? seriesId.value}/drafts/${revision.id}`,
            query: route.query
          })
        } else {
          currentDraftId.value = revisionId
        }
        // 重新拉一次完整装饰后的草稿，确保 profiles 与 ingredientsRevision 完整无缺失
        detail = await recipeDesignerApi.getDraft(revisionId)
        if (reqSeq !== loadDraftSeq) return
      } catch {
        if (reqSeq !== loadDraftSeq) return
        ElMessage.error('正式版本无法直接编辑，进入修订版失败')
        initialLoading.value = false
        router.push('/recipe-designer')
        return
      }
    }
    draft.value = detail
    syncReferenceDog()
    const mappedItems = (detail.items ?? []).map((item) =>
      attachItemClientKey(item)
    )
    items.value = mappedItems
    // 空白新草稿且用户未手动自定义当前档位时，仅在当前会话临时展开原料库，不污染持久化配置
    ephemeralLibraryExpandedForDraftId.value =
      mappedItems.length === 0 && !activeLayout.value.customized ? detail.id : null
    resetSync(detail.id, detail.ingredientsRevision, mappedItems)
    resetHistory(mappedItems)
    // 带上当前原料：跨阶段复制/切换阶段会换掉原料 id，缓存对不上时会自动重新拉取
    await loadInputs(detail.id, detail.fediafDogScenario, mappedItems)
  } catch {
    if (reqSeq === loadDraftSeq) {
      ElMessage.error('草稿加载失败')
    }
  } finally {
    if (reqSeq === loadDraftSeq) {
      initialLoading.value = false
    }
  }
}

/** 切换该配方系列的生命阶段：打开目标阶段的草稿（无草稿时自动新建并带入当前内容） */
async function handleSwitchStage(scenario: string) {
  if (!draft.value || switchingStage.value) return
  if (scenario === draft.value.fediafDogScenario) return
  // 订单定制：原地换这一份草稿的阶段，不另开阶段草稿（2026-10-30）
  if (orderId.value) {
    await switchOrderDesignStage(scenario)
    return
  }
  const targetLabel = FEDIAF_DOG_SCENARIO_LABELS[scenario as FediafDogScenario] ?? scenario
  try {
    await ElMessageBox.confirm(
      `确认切换到「${targetLabel}」阶段吗？\n将把当前配方内容复制到该阶段（若该阶段已有草稿则直接打开），当前草稿不受影响。`,
      '切换生命阶段',
      {
        type: 'warning',
        confirmButtonText: '确认切换',
        cancelButtonText: '取消'
      }
    )
  } catch {
    return
  }
  switchingStage.value = true
  try {
    const flushed = await flushNow()
    if (!flushed || hasPending() || saveStatus.value === 'error' || saveStatus.value === 'conflict') {
      ElMessage.warning('当前修改尚未保存成功，已取消切换阶段，请先处理保存异常')
      return
    }
    const payload: CreateRecipeSeriesStageDraftPayload = {
      scenario: scenario as FediafDogScenario,
      sourceDraftId: currentDraftId.value
    }
    const next = await recipeDesignerApi.createSeriesStageDraft(seriesId.value, payload)
    currentDraftId.value = next.id
    router.replace({
      path: `/recipe-designer/series/${seriesId.value}/drafts/${next.id}`,
      query: route.query
    })
    await loadDraft(next.id)
    ElMessage.success(`已切换到「${targetLabel}」`)
  } catch {
    // 错误提示由拦截器统一处理
  } finally {
    switchingStage.value = false
  }
}

/**
 * 本单设计换生命阶段（2026-10-30）：原地改这一份草稿的阶段，原料不动。
 *
 * 为什么不能像产品线那样另开阶段草稿：订单卡片锁着这一份草稿，
 * 另开一份会出现「界面看到的是新的、加入待提交取走的是旧的」。
 *
 * 已加入待提交的那份，后端会先退回「编辑中」并清掉按旧阶段生成的暂存食谱，
 * 所以提示里必须说清楚「需要重新加入」，否则会以为已经交过了。
 */
async function switchOrderDesignStage(scenario: string) {
  if (!draft.value || !orderId.value) return
  const targetLabel =
    FEDIAF_DOG_SCENARIO_LABELS[scenario as FediafDogScenario] ?? scenario
  const wasReady = currentOrderSlot.value?.status === 'READY'

  try {
    await ElMessageBox.confirm(
      [
        `确认把这份设计改为「${targetLabel}」阶段吗？`,
        '原料、克数与展示资料保持不变，营养评估会按新阶段重新计算。',
        wasReady
          ? '这一份已经加入过本单待提交，换阶段后会退回「编辑中」，需要重新点一次「加入本单待提交」。'
          : ''
      ]
        .filter(Boolean)
        .join('\n'),
      '切换生命阶段',
      {
        type: 'warning',
        confirmButtonText: '确认切换',
        cancelButtonText: '取消'
      }
    )
  } catch {
    return
  }

  switchingStage.value = true
  try {
    // 先把还在保存队列里的克数 / 排序刷完，否则紧接着刷新草稿会把它们丢掉
    const flushed = await flushNow()
    if (!flushed || hasPending() || saveStatus.value === 'error' || saveStatus.value === 'conflict') {
      ElMessage.warning('还有改动尚未保存成功，请稍候再试')
      return
    }
    const result = await orderRecipeDesignApi.switchStage(orderId.value, designId.value, scenario)
    await loadDraft(currentDraftId.value)
    await loadOrderDesignWorkspace()
    ElMessage.success(
      result.status === 'EDITING' && wasReady
        ? `已切换到「${targetLabel}」，请重新加入本单待提交`
        : `已切换到「${targetLabel}」`
    )
  } catch {
    // 错误提示由拦截器统一处理
  } finally {
    switchingStage.value = false
  }
}

/** 一键恢复正式版：丢弃未发布修改，回到最近一次发布的正式版本 */
async function handleRevert() {
  if (!draft.value) return
  try {
    await ElMessageBox.confirm(
      '将丢弃本草稿的全部未发布修改，恢复为最近一次发布的正式版本。确定继续吗？',
      '恢复正式版',
      {
        type: 'warning',
        confirmButtonText: '恢复',
        cancelButtonText: '取消'
      }
    )
  } catch {
    return
  }
  reverting.value = true
  try {
    discardPending()
    await recipeDesignerApi.revertDraftToLatestOfficial(currentDraftId.value)
    // 统一再拉一次完整装饰后的草稿，确保 profiles / ingredientsRevision 齐全
    const reverted = await recipeDesignerApi.getDraft(currentDraftId.value)
    draft.value = reverted
    const mappedItems = (reverted.items ?? []).map((item) =>
      attachItemClientKey(item)
    )
    items.value = mappedItems
    resetSync(reverted.id, reverted.ingredientsRevision, mappedItems)
    resetHistory(mappedItems)
    await loadInputs(reverted.id, reverted.fediafDogScenario, mappedItems)
    void catalogInsightRef.value?.refresh?.()
    ElMessage.success('已恢复正式版')
  } catch {
    // 错误提示由拦截器统一处理
  } finally {
    reverting.value = false
  }
}

async function handleAddOption(
  option: RecipeDesignerIngredientOption,
  targetProfile?: IngredientNutritionProfileOption,
  weightG?: number,
  nutrientKey?: string
) {
  if (!draft.value || isReadOnlyPreview.value) return
  const profile =
    targetProfile ??
    option.nutritionProfiles.find((candidate) => candidate.isPrimary) ??
    option.nutritionProfiles[0]
  if (!profile) {
    ElMessage.warning(`「${option.name}」暂无可用营养档案，无法加入配方`)
    return
  }

  /**
   * 补剂必须先明确目标营养素（默认目标或人工选择），
   * 不允许绕过弹窗直接写入，也不做营养缺口推断。
   */
  if (isSupplementOption(option)) {
    await openSupplementTargetAddDialog(
      option,
      profile,
      weightG ?? 1,
      nutrientKey
    )
    return
  }

  const clientKey = generateItemClientKey()
  const nextWeightG = weightG ?? 100
  const newItem: DesignerItem = {
    id: clientKey,
    clientKey,
    name: option.name,
    ingredientId: option.id,
    ingredientName: option.name,
    ingredientType: option.type,
    ingredient: {
      id: option.id,
      name: option.name,
      type: option.type,
      unitDisplayLabel: option.unitDisplayLabel ?? null,
      purchaseUnit: option.purchaseUnit ?? null,
      properties: option.properties ?? null
    },
    nutritionFoodId: profile.nutritionFoodId,
    nutritionFoodName: profile.name,
    nutritionProfileDisplayName: profile.name,
    nutritionFood: {
      id: profile.nutritionFoodId,
      name: profile.name,
      nameEn: profile.nameEn ?? null
    },
    weightG: nextWeightG,
    includeInAssessment: true
  }

  items.value = [...items.value, newItem]
  itemsRevision.value += 1
  commitHistory(items.value, {
    label: `添加 ${option.name} ${formatWeightShort(newItem)}`,
    affectedKeys: [clientKey]
  })
  scheduleSync()
  const ok = await flushNow()
  if (!ok) {
    if (saveStatus.value !== 'conflict') {
      const rolledBack = rollbackLastCommit()
      if (rolledBack) {
        items.value = rolledBack
        itemsRevision.value += 1
      }
      reconcileAfterRollback()
    }
    return
  }
  await refreshInputsKeepingScroll()
}

function commitWeightChange(item: DesignerItem, weightG: number) {
  if (isReadOnlyPreview.value) return
  const before = Number(item.weightG ?? 0)
  if (!Number.isFinite(weightG) || weightG < 0) return
  if (weightG === before) return

  const clientKey = getItemClientKey(item)
  item.weightG = weightG
  itemsRevision.value += 1
  commitHistory(items.value, {
    label: `修改 ${itemDisplayName(item)} 用量 ${formatWeightShort(item, before)} → ${formatWeightShort(item, weightG)}`,
    affectedKeys: [clientKey],
    mergeKey: `weight:${clientKey}`,
    mergeLabelBuilder: (baseItems, nextItems) => {
      const baseItem = baseItems.find((c) => getItemClientKey(c) === clientKey)
      const nextItem = nextItems.find((c) => getItemClientKey(c) === clientKey)
      const fromText = baseItem
        ? formatWeightShort(baseItem)
        : formatWeightShort(item, before)
      const toText = nextItem
        ? formatWeightShort(nextItem)
        : formatWeightShort(item, weightG)
      return `修改 ${itemDisplayName(item)} 用量 ${fromText} → ${toText}`
    }
  })
  // 本地即时生效（修订号触发重新评估），防抖单飞同步
  scheduleSync()
}

function onWeightChange(item: DesignerItem, value: number | undefined) {
  const weightG = Number(value ?? 0)
  commitWeightChange(item, weightG)
}

function onToggleInclude(item: DesignerItem, value: boolean) {
  const after = Boolean(value)
  const before = item.includeInAssessment !== false
  if (after === before) return
  const clientKey = getItemClientKey(item)
  item.includeInAssessment = after
  itemsRevision.value += 1
  commitHistory(items.value, {
    label: `${after ? '启用' : '停用'} ${itemDisplayName(item)} 计入评估`,
    affectedKeys: [clientKey]
  })
  scheduleSync()
}

/** 弹窗内修改原料用量：按稳定 clientKey 查找，兼容回退 id */
async function applyItemWeight(itemId: string, weightG: number): Promise<void> {
  const item = items.value.find(
    (candidate) =>
      getItemClientKey(candidate) === itemId || candidate.id === itemId
  )
  if (!item) return
  commitWeightChange(item, weightG)
}

async function handleRemoveItem(item: DesignerItem) {
  if (isReadOnlyPreview.value) return
  const clientKey = getItemClientKey(item)
  items.value = items.value.filter(
    (candidate) => getItemClientKey(candidate) !== clientKey
  )
  itemsRevision.value += 1
  commitHistory(items.value, {
    label: `删除 ${itemDisplayName(item)} ${formatWeightShort(item)}`,
    affectedKeys: [clientKey]
  })
  scheduleSync()
}

let reorderBeforeKeys: string[] = []

function handleReorderStart() {
  reorderBeforeKeys = items.value.map((item) => getItemClientKey(item))
}

async function handleReorder() {
  if (!draft.value) return
  const afterKeys = items.value.map((item) => getItemClientKey(item))
  const changed =
    afterKeys.length !== reorderBeforeKeys.length ||
    afterKeys.some((key, index) => key !== reorderBeforeKeys[index])
  if (!changed) return

  const movedKeys = afterKeys.filter(
    (key, index) => key !== reorderBeforeKeys[index]
  )
  commitHistory(items.value, {
    label: '调整原料顺序',
    affectedKeys: movedKeys
  })
  scheduleSync()
}

/**
 * 等正在进行的保存请求落地（最多 timeoutMs）。
 *
 * `flushNow()` 遇到已有保存在飞时会立即返回；上线检查读的是服务器上的草稿，
 * 不等一下就会和保存请求赛跑，检查结果可能落后一次修改。
 */
function waitForSaveIdle(timeoutMs = 5000): Promise<void> {
  if (!hasPending()) return Promise.resolve()
  return new Promise((resolve) => {
    let timer: ReturnType<typeof setTimeout> | null = null
    const finish = () => {
      stop()
      if (timer) clearTimeout(timer)
      resolve()
    }
    const stop = watch([saveStatus, willAutoRetry], () => {
      if (!hasPending()) {
        finish()
        return
      }
      // 自动重试已经放弃或版本冲突时不再干等，立刻交由调用方阻断提示
      if (
        saveStatus.value === 'conflict' ||
        (saveStatus.value === 'error' && !willAutoRetry.value)
      ) {
        finish()
      }
    })
    timer = setTimeout(finish, timeoutMs)
  })
}

/**
 * 打开「上线检查」抽屉（产品线 / 本单设计都可用）。
 *
 * 不跳转路由：检查结果在抽屉里看；先把未落盘修改刷完，避免读到旧版本。
 * 公共门槛 + 产品展示对两种设计都生效，分支条件按设计模式各自检查。
 */
async function openLaunchReadiness() {
  if (!draft.value) {
    ElMessage.warning('草稿加载完成后才能做上线检查')
    return
  }
  if (launchCheckOpening.value) return

  launchCheckOpening.value = true
  try {
    await flushNow()
    if (hasPending()) {
      await waitForSaveIdle()
    }
    if (hasPending() || saveStatus.value === 'error' || saveStatus.value === 'conflict') {
      ElMessage.error('还有改动尚未保存成功，已停止本次上线检查；请等待保存完成后再试')
      return
    }
    if (!isOrderDesign.value && seriesId.value) {
      launchReadinessVisible.value = false
      seriesReleaseDrawerVisible.value = true
    } else {
      launchReadinessVisible.value = true
    }
  } finally {
    launchCheckOpening.value = false
  }
}

/**
 * 上线检查 → 去食谱列表的「发布 / 更新」。
 *
 * 发布是整条系列的动作，统一收在按系列组织的列表页，编辑器不提供第二个入口；
 * 这里把系列 id / 名称带过去，列表页打开后直接弹出对应系列的抽屉，
 * 不让管理员自己在一堆卡片里找。
 */
const LIFE_STAGE_TO_SCENARIO: Record<string, FediafDogScenario> = {
  HIGH_ACTIVITY_ADULT: 'ADULT_MER_110',
  LOW_ACTIVITY_ADULT_OR_SENIOR: 'ADULT_MER_95',
  PUPPY_14_WEEKS_PLUS: 'LATE_GROWTH',
  PUPPY_UNDER_14_WEEKS: 'EARLY_GROWTH_REPRODUCTION',
  REPRODUCTION: 'REPRODUCTION'
}

/** 从右侧 5 阶段面板或系列发布抽屉直接切换目标阶段（已有草稿或已就绪设计单直接打开，空白才新建草稿） */
async function handleSwitchStageByLifeStage(lifeStage: string) {
  const scenario = LIFE_STAGE_TO_SCENARIO[lifeStage]
  if (!scenario || !seriesId.value || switchingStage.value) return
  if (draft.value?.fediafDogScenario === scenario) return
  switchingStage.value = true
  try {
    const flushed = await flushNow()
    if (!flushed || hasPending() || saveStatus.value === 'error' || saveStatus.value === 'conflict') {
      ElMessage.warning('当前修改尚未保存成功，已取消切换阶段，请先处理保存异常')
      return
    }
    const existingStageDraftId =
      catalogInsightRef.value?.getStageDraftId?.(lifeStage) ?? null
    const nextDraftId =
      existingStageDraftId ||
      (
        await recipeDesignerApi.createSeriesStageDraft(seriesId.value, {
          scenario
        })
      ).id
    currentDraftId.value = nextDraftId
    seriesReleaseDrawerVisible.value = false
    router.replace({
      path: `/recipe-designer/series/${seriesId.value}/drafts/${nextDraftId}`,
      query: route.query
    })
    await loadDraft(nextDraftId)
    void catalogInsightRef.value?.refresh()
    ElMessage.success(`已切换到「${SERIES_LIFE_STAGE_LABELS[lifeStage] ?? lifeStage}」`)
  } catch {
    // 错误提示由拦截器处理
  } finally {
    switchingStage.value = false
  }
}

async function handleCatalogIngredientsCopied() {
  // 用户已明确确认从其他阶段覆盖当前原料：先丢弃本地未发出的防抖同步，再压入同一条历史线
  discardPending()
  await reloadExternalItemsAsSnapshot('复制其他阶段原料')
  void catalogInsightRef.value?.refresh()
}

async function openSeriesReleaseDrawerInEditor() {
  launchReadinessVisible.value = false
  if (draft.value) {
    try {
      await flushNow()
      if (hasPending()) {
        await waitForSaveIdle()
      }
    } catch {
      // 保存异常不阻塞查看发布抽屉
    }
  }
  seriesReleaseDrawerVisible.value = true
}

async function handleSeriesReleaseUpdated() {
  await loadDraft(currentDraftId.value)
  void catalogInsightRef.value?.refresh()
}

function goToSeriesListFromCheck(): void {
  if (seriesId.value && !isOrderDesign.value) {
    openSeriesReleaseDrawerInEditor()
    return
  }
  launchReadinessVisible.value = false
  const query: Record<string, string> = {}
  if (seriesId.value) query.releaseSeriesId = seriesId.value
  const name = String(
    draft.value?.series?.name || draft.value?.name || ''
  ).trim()
  if (name) query.releaseSeriesName = name
  void router.push({ path: '/recipe-designer', query })
}

function backToOrderWorkspace() {
  if (!orderId.value) return
  router.push(`/order-design/${encodeURIComponent(orderId.value)}`)
}

async function handleOrderStaged() {
  launchReadinessVisible.value = false
  await loadOrderDesignWorkspace()
  if (orderId.value) {
    await router.push(`/order-design/${encodeURIComponent(orderId.value)}`)
  }
}

/**
 * 售后改稿交付完成（2026-11-24）。
 *
 * 和普通「加入待提交」不同：交付已经做完，不把人带回工作台，
 * 只刷新本单状态（顶部横幅那份会变成「已交付」）。
 */
async function handleAftersaleRedelivered() {
  launchReadinessVisible.value = false
  await loadOrderDesignWorkspace()
}

function handleStagePublished() {
  launchReadinessVisible.value = false
  router.push('/recipe-designer')
}

function goBack() {
  if (orderId.value) {
    backToOrderWorkspace()
    return
  }
  try {
    const saved = sessionStorage.getItem('recipe-designer:last-list-url')
    if (saved && saved.startsWith('/recipe-designer') && !saved.includes('/drafts/')) {
      router.push(saved)
      return
    }
  } catch {
    // 忽略存储受限
  }
  router.push('/recipe-designer')
}

let beforeUnloadRegistered = false
let freshDiscardHandled = false
const handleBeforeUnload = (event: BeforeUnloadEvent) => {
  if (hasPending()) {
    event.preventDefault()
    event.returnValue = ''
  }
}
function registerBeforeUnload() {
  if (beforeUnloadRegistered) return
  beforeUnloadRegistered = true
  window.addEventListener('beforeunload', handleBeforeUnload)
}

onBeforeRouteLeave(async (to) => {
  const currentSeriesId = seriesId.value
  if (
    to.name === 'RecipeDesignerEditor' &&
    String(to.params.seriesId || '') === currentSeriesId
  ) {
    return
  }
  if (hasPending()) {
    const flushed = await flushNow()
    if (!flushed || hasPending() || saveStatus.value === 'error' || saveStatus.value === 'conflict') {
      try {
        await ElMessageBox.confirm(
          '当前仍有未保存成功的配方修改，直接离开将丢失未保存改动。确认离开吗？',
          '仍有未保存修改',
          {
            type: 'warning',
            confirmButtonText: '放弃修改并离开',
            cancelButtonText: '留下继续保存'
          }
        )
      } catch {
        return false
      }
      clearFreshCreatedSeries(currentSeriesId)
      freshDiscardHandled = true
      return
    }
    // 刷盘后如果仍有原料，则无需走空白回收；若用户删光原料归零且未做其他设置，继续向下判断是否自动回收
    if (items.value.length > 0) {
      clearFreshCreatedSeries(currentSeriesId)
      freshDiscardHandled = true
      return
    }
  }
  if (freshDiscardHandled || !currentSeriesId) return
  const record = getFreshCreatedSeries(currentSeriesId)
  if (!record) return
  const shouldDiscard = shouldAttemptDiscardFreshSeries({
    record,
    isOrderDesign: isOrderDesign.value,
    itemCount: items.value.length,
    hasPendingChanges: hasPending(),
    currentSeriesName: draft.value?.series?.name ?? draft.value?.name,
    hasCustomSetup: freshSeriesTouched.value || Boolean(referenceDogId.value)
  })
  freshDiscardHandled = true
  clearFreshCreatedSeries(currentSeriesId)
  if (shouldDiscard) {
    await recipeDesignerApi
      .discardEmptySeries(currentSeriesId, {
        expectedInitialName: record.initialName
      })
      .catch(() => undefined)
  }
})

function handleKeydown(event: KeyboardEvent) {
  const action = shouldHandleUndoShortcut(event, {
    blocked:
      initialLoading.value ||
      switchingStage.value ||
      reverting.value ||
      isReadOnlyPreview.value,
    hasBlockingOverlay: hasVisibleBlockingOverlayInDom
  })
  if (!action) return
  event.preventDefault()
  if (action === 'undo') undo()
  else redo()
}

onMounted(() => {
  syncScreenTierFromCanvas()
  if (typeof ResizeObserver !== 'undefined' && editorBodyRef.value) {
    canvasResizeObserver = new ResizeObserver(() => {
      syncScreenTierFromCanvas()
    })
    canvasResizeObserver.observe(editorBodyRef.value)
  }
  window.addEventListener('resize', syncScreenTierFromCanvas)
  window.addEventListener('storage', handleLayoutStorageSync)
  registerBeforeUnload()
  window.addEventListener('keydown', handleKeydown)
  window.addEventListener('focus', handleVisibilityOrFocus)
  document.addEventListener('visibilitychange', handleVisibilityOrFocus)
  void loadDraft()
  void loadOrderDesignWorkspace()
})

// 切换爱犬时清空旧过敏原关键词，防止新爱犬加载完成前误显上一只狗的过敏红线
watch(referenceDogId, () => {
  dogAllergenKeywords.value = []
})

watch(
  () => [route.params.draftId, route.query.orderId, route.query.designId] as const,
  async ([nextDraftId, nextOrderId], [, prevOrderId]) => {
    const targetId = String(nextDraftId || '').trim()
    if (nextOrderId && nextOrderId !== prevOrderId) {
      void loadOrderDesignWorkspace()
    }
    if (!targetId || targetId === currentDraftId.value) return
    if (hasPending()) {
      const flushed = await flushNow()
      if (!flushed) {
        ElMessage.warning('当前修改尚未保存成功，请先处理后再切换')
        return
      }
    }
    freshDiscardHandled = false
    freshSeriesTouched.value = false
    currentDraftId.value = targetId
    await loadDraft(targetId)
    if (orderId.value) {
      void loadOrderDesignWorkspace()
    }
  }
)

onBeforeUnmount(() => {
  stopPaneResize?.()
  canvasResizeObserver?.disconnect()
  canvasResizeObserver = null
  window.removeEventListener('resize', syncScreenTierFromCanvas)
  window.removeEventListener('storage', handleLayoutStorageSync)
  if (highlightTimer) {
    clearTimeout(highlightTimer)
    highlightTimer = null
  }
  window.removeEventListener('keydown', handleKeydown)
  window.removeEventListener('focus', handleVisibilityOrFocus)
  document.removeEventListener('visibilitychange', handleVisibilityOrFocus)
  window.removeEventListener('beforeunload', handleBeforeUnload)
  beforeUnloadRegistered = false
  if (hasPending()) {
    void flushNow()
  }
})
</script>

<style scoped>
.designer-editor {
  display: flex;
  flex-direction: column;
  height: 100%;
  box-sizing: border-box;
  /* 本页五栏合计约 1500px，由 .editor-body 自己横向滚动；
     这里只保证自己不被父级 flex 压窄。 */
  min-width: 0;
  flex-shrink: 0;
}
.production-steps-drawer-empty {
  padding: 32px 16px;
  font-size: 13px;
  color: #909399;
  text-align: center;
}
.external-update-banner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 8px 16px;
  background: #ecf5ff;
  border-bottom: 1px solid #b3d8ff;
  color: #1f4f82;
  font-size: 13px;
}
.readonly-preview-banner {
  padding: 8px 16px;
  background: #fdf6ec;
  border-bottom: 1px solid #f3d19e;
  color: #8c5a11;
  font-size: 13px;
  font-weight: 500;
}
.external-update-banner__text {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}
.external-update-banner__icon {
  color: #409eff;
  flex-shrink: 0;
}
.external-update-banner__actions {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}
.pane-title__actions {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  margin-left: auto;
}
.dashboard-pane {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
}
.dashboard-empty-tip {
  padding: 28px 16px;
  text-align: center;
  font-size: 12px;
  color: #909399;
  line-height: 1.6;
}
.aux-dock-group {
  display: contents;
}
.aux-dock-group.is-docked {
  display: flex;
  flex-direction: column;
  flex-shrink: 0;
  min-width: 240px;
  min-height: 0;
  overflow: hidden;
  background: #fafbfc;
}
.pane.is-docked-child {
  width: 100% !important;
  min-width: 0 !important;
  flex: 1;
}
.dock-tabs {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 4px;
  padding: 0 8px;
  min-height: 38px;
  border-bottom: 1px solid #ebeef5;
  background: #fafafa;
  flex-shrink: 0;
}
.dock-tabs__nav {
  display: flex;
  align-items: stretch;
  gap: 2px;
  min-width: 0;
  overflow-x: auto;
}
.dock-tab {
  position: relative;
  padding: 9px 8px;
  border: none;
  border-bottom: 2px solid transparent;
  background: transparent;
  font-size: 13px;
  font-weight: 500;
  color: #606266;
  cursor: pointer;
  white-space: nowrap;
  transition: color 0.15s, border-color 0.15s;
}
.dock-tab:hover {
  color: #409eff;
}
.dock-tab.is-active {
  color: #409eff;
  font-weight: 600;
  border-bottom-color: #409eff;
}
.pane-collapsed-strip {
  width: 28px;
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  writing-mode: vertical-rl;
  font-size: 12px;
  letter-spacing: 2px;
  color: #606266;
  background: #fafafa;
  border-left: 1px solid #ebeef5;
  border-right: 1px solid #ebeef5;
  cursor: pointer;
  user-select: none;
  transition: background-color 0.15s, color 0.15s;
}
.pane-collapsed-strip:hover {
  color: #409eff;
  background: #f0f7ff;
}
.editor-header {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px 10px;
  padding: 10px 14px;
  border-bottom: 1px solid #e4e7ed;
  background: #fff;
  flex-shrink: 0;
}
.order-design-banner {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px 14px;
  padding: 8px 16px;
  background: #f0f9eb;
  border-bottom: 1px solid #e1f3d8;
  font-size: 12px;
  color: #606266;
  flex-shrink: 0;
}
.order-design-banner__info {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}
.order-design-banner__badge {
  background: #67c23a;
  color: #fff;
  border-radius: 4px;
  padding: 2px 8px;
  font-weight: 600;
}
.order-design-banner__order {
  font-weight: 600;
  color: #303133;
}
.order-design-banner__actions {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-left: auto;
}
.order-design-banner__lock {
  color: #909399;
}
.order-design-banner__warning {
  flex-basis: 100%;
  color: #e6a23c;
  line-height: 1.6;
}
.header-info {
  flex: 1 1 440px;
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px 8px;
  min-width: 0;
}
.draft-name {
  font-weight: 600;
  font-size: 15px;
  min-width: 72px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.design-mode-tag {
  flex-shrink: 0;
}
.rename-hint {
  margin-top: 6px;
  font-size: 11.5px;
  line-height: 1.5;
  color: #909399;
}
.stage-tag {
  color: #909399;
  font-size: 12px;
  background: #f5f7fa;
  border-radius: 4px;
  padding: 2px 8px;
  flex-shrink: 0;
  white-space: nowrap;
}
.stage-switch-btn {
  flex-shrink: 0;
}
.stage-current {
  color: #909399;
  margin-left: 4px;
}
.header-right {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px 8px;
  flex-shrink: 0;
  margin-left: auto;
}
.header-right :deep(.el-button + .el-button) {
  margin-left: 0;
}
.wrapup-status-capsule {
  height: 30px;
  padding: 0 10px !important;
  border-radius: 7px;
  border: 1px solid #dcdfe6;
  background: #f5f7fa;
  color: #303133;
  font-size: 12px;
  white-space: nowrap;
  transition: background-color 0.15s ease, border-color 0.15s ease;
}
.wrapup-status-capsule.is-readonly {
  border-color: #dcdfe6;
  background: #f5f7fa;
}
.wrapup-status-capsule.is-readonly:not(.is-disabled):hover,
.wrapup-status-capsule.is-readonly:not(.is-disabled):active {
  border-color: #c0c4cc;
  background: #ebeef5 !important;
}
.wrapup-status-capsule.is-ready {
  border-color: #c2e7b0;
  background: #f0f9eb;
}
.wrapup-status-capsule.is-ready:not(.is-disabled):hover,
.wrapup-status-capsule.is-ready:not(.is-disabled):active {
  border-color: #95d475;
  background: #e1f3d8 !important;
}
.wrapup-status-capsule.is-incomplete {
  border-color: #f3d19e;
  background: #fdf6ec;
}
.wrapup-status-capsule.is-incomplete:not(.is-disabled):hover,
.wrapup-status-capsule.is-incomplete:not(.is-disabled):active {
  border-color: #eebe77;
  background: #faecd8 !important;
}
.wrapup-status-capsule.is-active,
.wrapup-status-capsule.is-active:not(.is-disabled):hover,
.wrapup-status-capsule.is-active:not(.is-disabled):active {
  border-color: #409eff;
  background: #ecf5ff !important;
}
.wrapup-status-capsule.is-disabled,
.wrapup-status-capsule.is-disabled:hover {
  border-color: #ebeef5;
  background: #f5f7fa !important;
  color: #c0c4cc;
}
.wrapup-capsule-label {
  font-weight: 600;
  color: inherit;
}
.wrapup-status-capsule.is-active:not(.is-disabled) .wrapup-capsule-label {
  color: #409eff;
}
.wrapup-capsule-sep {
  display: inline-block;
  width: 1px;
  height: 12px;
  margin: 0 7px;
  background: #dcdfe6;
  vertical-align: middle;
}
.wrapup-capsule-pills,
.wrapup-capsule-compact {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 12px;
  font-weight: 500;
}
.wrapup-capsule-dot {
  color: #c0c4cc;
}
.wrapup-capsule-item.is-ok,
.wrapup-capsule-compact.is-ok {
  color: #529b2e;
}
.wrapup-capsule-item.is-warn,
.wrapup-capsule-compact.is-warn {
  color: #d4820a;
}
.wrapup-capsule-item.is-muted,
.wrapup-capsule-compact.is-muted {
  color: #909399;
}
.save-status {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 12px;
  color: #909399;
}
.save-status.saving {
  color: #409eff;
}
.save-status.error {
  color: #f56c6c;
}
.save-status.conflict {
  color: #e6a23c;
}
.history-btn-wrap {
  display: inline-flex;
  align-items: center;
}
.history-count {
  margin-left: 2px;
  font-size: 11px;
  color: #909399;
}
.editor-body {
  flex: 1;
  display: flex;
  min-height: 0;
  /* 三档自适应默认保证零横滚；若用户主动在窄屏强展五栏，仍允许横向滚动防止裁切 */
  overflow-x: auto;
  overflow-y: hidden;
}
.pane {
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  background: #fff;
}
.pane-library {
  width: 230px;
  min-width: 200px;
  flex-shrink: 0;
}
.pane-items {
  flex: 1;
  min-width: 320px;
  /* 不参与压缩：否则窗口变窄时这一栏会被挤到只剩几十像素，
     原料名（.item-main）连同用量输入框一起被压没。
     宽度的增减由两侧的分界线拖动决定，见 .pane-splitter。 */
  flex-shrink: 0;
}
.pane-dashboard {
  width: 265px;
  min-width: 230px;
  flex-shrink: 0;
  background: #fafbfc;
  overflow: hidden;
}
.pane-right {
  width: 320px;
  min-width: 280px;
  flex-shrink: 0;
}
.pane-dog {
  width: 280px;
  min-width: 240px;
  flex-shrink: 0;
}

/* 五栏之间的拖动分界（2026-10-29）：平时是一条 1px 分隔线，悬停变蓝 */
.pane-splitter {
  position: relative;
  flex: 0 0 7px;
  align-self: stretch;
  background: #fff;
  cursor: col-resize;
  touch-action: none;
}
.pane-splitter::before {
  content: '';
  position: absolute;
  top: 0;
  bottom: 0;
  left: 3px;
  width: 1px;
  background: #e4e7ed;
  transition: background-color .15s, width .15s, left .15s;
}
.pane-splitter:hover::before,
.pane-splitter:active::before {
  left: 2px;
  width: 3px;
  background: #409eff;
}
.assessing-bar {
  height: 2px;
  margin-bottom: 8px;
  background: linear-gradient(90deg, transparent, var(--el-color-primary), transparent);
  animation: assessing-pulse 1.2s ease-in-out infinite;
}

@keyframes assessing-pulse {
  0%, 100% { opacity: 0.35; }
  50% { opacity: 1; }
}

.assessment-pane {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
}
.dog-pane {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
}
.pane-title {
  padding: 10px 12px;
  font-weight: 600;
  font-size: 13px;
  border-bottom: 1px solid #ebeef5;
  background: #fafafa;
  flex-shrink: 0;
  display: flex;
  justify-content: space-between;
  align-items: center;
}
.item-count {
  font-weight: 400;
  color: #909399;
  font-size: 12px;
}
.item-list {
  flex: 1;
  overflow-y: auto;
  min-height: 0;
  padding: 6px;
}
.item-row {
  display: flex;
  align-items: center;
  gap: 5px;
  border: 1px solid #ebeef5;
  border-radius: 6px;
  padding: 6px 8px;
  margin-bottom: 5px;
  background: #fff;
  /* 2026-10-15 老板报的"用量/占比/开关/删除被换到原料名下一行"。
     2026-10-14 那次改动把 .item-main 写成 flex-basis: 100%，注释里说"宽窗口下与原来一致"，
     但 basis 100% 意味着原料名那一格**永远独占整行**，控件必然被挤到第二行，与窗口多宽无关
     （实测 1100 / 1280 / 1426 / 1600 宽的窗口全部换行）。
     现在恢复一行布局：名字与用量/占比/开关/删除同排；
     只有本栏真的窄到放不下（< 约 420px）时才换行，且换行时整组控件一起落到第二行
     （.item-controls 作为一整块，避免出现"名字+用量一行、占比+删除另一行"的碎行）。
     实测窗口 ≥ 1700px（五栏都能完整显示）时，名字列宽度与 2026-10-14 之前完全一致。 */
  flex-wrap: wrap;
}
.item-row:hover {
  border-color: #c6e2ff;
}
.item-row-excluded {
  opacity: 0.6;
}
.item-row-highlight {
  border-color: #409eff;
  background: #ecf5ff;
  transition: background-color 0.35s ease, border-color 0.35s ease;
}
.drag-handle {
  cursor: grab;
  color: #c0c4cc;
  font-size: 16px;
  flex-shrink: 0;
}
.drag-ghost {
  opacity: 0.4;
}
/* 类型标签：食材 / 补剂 */
.item-type-tag {
  flex-shrink: 0;
  font-size: 11px;
  line-height: 1;
  padding: 3px 6px;
  border-radius: 4px;
  white-space: nowrap;
}
.item-type-tag.food {
  color: #409eff;
  background: #ecf5ff;
}
.item-type-tag.supplement {
  color: #e6a23c;
  background: #fdf6ec;
}
.item-main {
  /* 见 .item-row 说明：这里只声明"原料名至少留 ~140px"的基准宽度，
     宽度够就与右侧控件同排（原来的一行布局），不够才整组控件换行。
     ⚠️ 不要写回 flex: 1 1 100%（那会让任何宽度下都强制换行），
     也不要写 flex: 1（基准 0 会让名字在窄窗口被压到几十像素、只剩省略号）。 */
  flex: 1 1 140px;
  min-width: 0;
}
.item-name {
  font-size: 13px;
  font-weight: 500;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.item-supplement-row {
  flex-basis: 100%;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  padding: 2px 0 0 22px;
}
.item-target-missing {
  font-size: 11px;
  color: #f56c6c;
}
.item-preparation-inline {
  display: inline-flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  min-width: 0;
}
.preparation-label {
  flex-shrink: 0;
  font-size: 11px;
  color: #909399;
}
.item-preparation-hint {
  flex-basis: 100%;
  padding-left: 22px;
  font-size: 11px;
  line-height: 1.5;
  color: #e6a23c;
}
.item-preparation {
  margin-left: 6px;
  color: #909399;
}
.item-preparation-mismatch {
  color: #e6a23c;
}
.item-meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px;
  margin-top: 2px;
  font-size: 11px;
  color: #909399;
  min-width: 0;
}
.item-profile-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  max-width: 100%;
}
.item-profile-select {
  max-width: 168px;
  height: 22px;
  padding: 0 6px;
  font-size: 11px;
  color: #606266;
  background: #fff;
  border: 1px solid #dcdfe6;
  border-radius: 3px;
  outline: none;
  cursor: pointer;
}
.item-profile-select:hover,
.item-profile-select:focus {
  border-color: #409eff;
}
.profile-memory-badge {
  font-size: 10px;
  color: #b88230;
  background: #fdf6ec;
  border: 1px solid #f5dab1;
  border-radius: 3px;
  padding: 0 4px;
  line-height: 16px;
  cursor: help;
}
/* 预处理 + 用量 + 占比 + 开关/删除：作为一个整体参与换行。
   本栏够宽时整组贴在原料名右侧；窄到放不下时整组落到下一行，
   并允许控件组内部继续换行，避免横向溢出。 */
.item-controls {
  display: flex;
  align-items: center;
  gap: 5px;
  flex-shrink: 0;
  flex-wrap: wrap;
  justify-content: flex-end;
  max-width: 100%;
}
/* 用量编辑 */
.weight-editor {
  display: flex;
  align-items: center;
  gap: 3px;
  flex-shrink: 0;
}
.weight-editor .weight-input {
  width: 72px;
}
/* 覆盖 Element Plus .el-input-number.is-without-controls 默认左右各 15px 留白，
   避免窄输入框（如 68px/72px）里 3–6 位数字被左右裁切。 */
.weight-editor :deep(.el-input-number.is-without-controls .el-input__wrapper),
.weight-editor :deep(.el-input__wrapper) {
  padding-left: 6px;
  padding-right: 6px;
}
.weight-editor :deep(.el-input__inner) {
  padding: 0;
  font-variant-numeric: tabular-nums;
}
.weight-unit {
  font-size: 12px;
  color: #909399;
  white-space: nowrap;
}
/* 重量百分比 */
.item-ratio-column {
  flex-shrink: 0;
  width: 46px;
  text-align: right;
}
.item-ratio {
  font-size: 12px;
  color: #606266;
  font-weight: 500;
}
/* 开关 + 删除 */
.item-action-stack {
  display: flex;
  align-items: center;
  gap: 0;
  flex-shrink: 0;
}
.dog-pane {
  padding: 0 12px;
  box-sizing: border-box;
}

/* ---------- 配方明细列头 + 固定列宽（2026-10-29） ---------- */
/* 列头与原料行共用这一组列宽。这一栏窄到放不下时，
   由文件末尾的容器查询退回原来的「换行 + 行内小字」布局。 */
.pane-items {
  --item-grid: 22px 40px minmax(0, 1fr) 240px 92px 50px 56px 34px;
  container-type: inline-size;
  container-name: pane-items;
}
.item-list {
  /* 列头要贴在滚动区顶部，所以左右内边距挪到 .item-list-body；
     列头与行的内容都从 15px 起（6 内边距 + 1 边框 + 8 行内边距）。 */
  padding: 0;
}
.item-list-body {
  padding: 6px;
}
.item-col-head {
  position: sticky;
  top: 0;
  z-index: 2;
  display: grid;
  grid-template-columns: var(--item-grid);
  column-gap: 5px;
  align-items: center;
  height: 30px;
  padding: 0 15px;
  background: #f7f8fa;
  border-bottom: 1px solid #e4e7ed;
  font-size: 11.5px;
  color: #7f8a9a;
  letter-spacing: .02em;
}
.item-col-head .col-center { text-align: center; }
.item-col-head .col-right { text-align: right; }
.col-hint {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 11px;
  height: 11px;
  margin-left: 3px;
  border: 1px solid #c3cbd6;
  border-radius: 50%;
  font-size: 8px;
  line-height: 1;
  color: #aab4c1;
  vertical-align: 1px;
}
.item-row {
  display: grid;
  grid-template-columns: var(--item-grid);
  column-gap: 5px;
  align-items: center;
}
/* 宽屏：预处理/用量/占比/开关/删除不再包成一整块，直接成为网格里的列 */
.item-controls,
.item-action-stack {
  display: contents;
}
.drag-handle { justify-self: center; }
.item-type-tag { justify-self: center; }
.item-preparation-inline { width: 100%; }
.preparation-label { display: none; }
.item-ratio-column { width: auto; }
.item-preparation-hint,
.item-supplement-row { grid-column: 1 / -1; }
.item-row :deep(.el-switch),
.item-row :deep(.el-button) { justify-self: center; }

/* 这一栏窄于 760px 时（定制常驻 AI 对话或窄窗口）：
   改为「上主（名称 + 克重/占比/开关/删除）+ 下辅（生熟档案 + 预处理）」紧凑两行网格。 */
@container pane-items (max-width: 760px) {
  .pane-title {
    flex-wrap: wrap;
    gap: 4px 8px;
    padding: 8px 10px;
  }
  .item-count {
    margin-left: auto;
    font-size: 11.5px;
    white-space: nowrap;
  }
  .item-col-head { display: none; }
  .item-row {
    display: grid;
    grid-template-columns: 16px 34px minmax(56px, 1fr) 86px 42px 32px 24px;
    column-gap: 4px;
    row-gap: 5px;
    align-items: center;
    padding: 6px 8px;
  }
  .item-main,
  .item-controls,
  .item-action-stack {
    display: contents;
  }
  .drag-handle {
    grid-column: 1;
    grid-row: 1;
    justify-self: center;
  }
  .item-type-tag {
    grid-column: 2;
    grid-row: 1;
    justify-self: center;
    padding: 2px 4px;
    font-size: 10.5px;
  }
  .item-name {
    grid-column: 3;
    grid-row: 1;
    min-width: 0;
  }
  .weight-editor {
    grid-column: 4;
    grid-row: 1;
    justify-self: end;
  }
  .weight-editor .weight-input {
    width: 68px;
  }
  .item-ratio-column {
    grid-column: 5;
    grid-row: 1;
    width: auto;
    justify-self: end;
  }
  .item-row :deep(.el-switch) {
    grid-column: 6;
    grid-row: 1;
    justify-self: center;
  }
  .item-row :deep(.el-button) {
    grid-column: 7;
    grid-row: 1;
    justify-self: center;
    padding: 0 2px;
    margin-left: 0;
  }
  .item-meta {
    grid-column: 2 / 4;
    grid-row: 2;
    margin-top: 0;
    min-width: 0;
    flex-wrap: nowrap;
  }
  .item-profile-select {
    flex: 1 1 auto;
    min-width: 0;
    max-width: 100%;
    height: 24px;
  }
  .profile-memory-badge {
    flex-shrink: 0;
  }
  .item-preparation-inline {
    grid-column: 4 / -1;
    grid-row: 2;
    width: 100%;
    min-width: 0;
  }
  .preparation-label {
    display: none;
  }
  .item-preparation-inline .preparation-method-field {
    width: 100%;
  }
  .item-preparation-inline :deep(.preparation-method-count) {
    display: none;
  }
  .item-preparation-inline:focus-within :deep(.preparation-method-count),
  .item-preparation-inline :deep(.preparation-method-count.is-over) {
    display: block;
  }
  .item-preparation-hint,
  .item-supplement-row {
    grid-column: 1 / -1;
    grid-row: auto;
    padding-left: 20px;
  }
}
</style>
