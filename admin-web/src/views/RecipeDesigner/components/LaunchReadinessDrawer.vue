<template>
  <el-drawer v-model="visible" size="760px" destroy-on-close :before-close="handleBeforeClose">
    <template #header>
      <div class="launch-readiness__heading">
        <div class="launch-readiness__heading-text">
          <span class="launch-readiness__title">
            {{ readiness?.designMode === 'ORDER' ? '收尾与交付（上线检查）' : '上线检查' }}
          </span>
          <span class="launch-readiness__subtitle">
            {{ readiness?.designMode === 'ORDER'
              ? '手动触发生成命名 / 步骤 / 设计思路 / AI 封面，核对无误后直接入仓交付'
              : '发布 / 加入待提交前共用门槛' }}
          </span>
        </div>
        <el-tag
          v-if="loading"
          size="small"
          type="info"
          effect="dark"
        >检查中…</el-tag>
        <el-tag
          v-else-if="readiness"
          size="small"
          :type="readiness.ready ? 'success' : 'danger'"
          effect="dark"
        >{{ launchReadinessStatusLabel(readiness.ready) }}</el-tag>
        <el-tag
          v-else-if="error"
          size="small"
          type="danger"
          effect="dark"
        >检查失败</el-tag>
      </div>
    </template>

    <div class="launch-readiness">
      <div class="launch-readiness__toolbar">
        <div class="launch-readiness__meta">
          <template v-if="readiness">
            <el-tag size="small" effect="plain">
              {{ launchReadinessModeLabel(readiness.designMode) }}
            </el-tag>
            <span class="launch-readiness__draft">
              草稿 {{ readiness.draftId }}
            </span>
          </template>
          <span v-else class="launch-readiness__draft">
            检查服务器上已保存的草稿
          </span>
        </div>
        <el-button
          size="small"
          :icon="Refresh"
          :loading="loading"
          :disabled="!draftId"
          @click="loadReadiness"
        >刷新检查</el-button>
      </div>

      <el-alert
        v-if="readiness"
        class="launch-readiness__mode-note"
        type="info"
        :closable="false"
        show-icon
        :title="launchReadinessModeNote(readiness.designMode)"
      />

      <div v-if="!readiness && !error" class="launch-readiness__loading">
        <el-skeleton :rows="6" animated />
      </div>

      <div v-else-if="error && !readiness" class="launch-readiness__error">
        <el-alert
          type="error"
          :closable="false"
          show-icon
          title="上线检查加载失败"
          :description="error"
        />
        <el-button
          type="primary"
          :loading="loading"
          @click="loadReadiness"
        >重试</el-button>
      </div>

      <div
        v-else-if="readiness"
        v-loading="loading"
        class="launch-readiness__content"
      >

        <!--
          2026-10-31：产品线的名称 / 归类 / 封面 / 卖点 / 角标都是系列级资料，
          统一在「发布 / 更新」里维护；这里只为订单定制保留改名入口
         （订单没有发布抽屉，名称只能在这里改）。
          历史独立草稿没有系列就整块不显示。
        -->
        <div
          v-if="readiness.seriesId && readiness.designMode === 'ORDER'"
          class="launch-readiness__series-block"
        >
          <div class="launch-readiness__series-row">
            <span class="launch-readiness__series-k">食谱名称</span>
            <AiNameField
              v-model="nameDraft"
              :series-id="readiness.seriesId"
              @saved="(name: string) => { nameDraft = name; loadReadiness() }"
            />
          </div>
        </div>
        <div
          class="launch-readiness__overview"
          :class="{ 'is-ready': readiness.ready, 'is-blocked': !readiness.ready }"
        >
          <el-icon
            v-if="readiness.ready"
            class="launch-readiness__overview-icon"
          ><CircleCheckFilled /></el-icon>
          <el-icon
            v-else
            class="launch-readiness__overview-icon"
          ><CircleCloseFilled /></el-icon>
          <div class="launch-readiness__overview-text">
            <div class="launch-readiness__overview-title">
              {{ launchReadinessStatusSummary(readiness) }}
            </div>
            <div class="launch-readiness__overview-sub">
              阻断 {{ readiness.blockers.length }} 项 · 提醒
              {{ readiness.warnings.length }} 项
            </div>
          </div>
        </div>

        <div
          v-if="readiness.designMode === 'ORDER'"
          class="launch-readiness__order-wrapup"
        >
          <div class="launch-readiness__wrapup-row">
            <div class="launch-readiness__wrapup-text">
              <div class="launch-readiness__wrapup-title">定制食谱手动收尾</div>
              <div class="launch-readiness__wrapup-desc">
                基于当前已保存的最新原料明细：可一键补齐空缺的命名、制作步骤、设计思路与 AI 封面图（生成 1 张直填保存）；修改配方后也可按勾选项重新生成。
              </div>
            </div>
            <div class="launch-readiness__wrapup-actions">
              <el-button
                type="primary"
                size="small"
                :loading="autofilling"
                :disabled="loading || staging || delivering"
                @click="handleAutofillWrapup"
              >AI 一键补齐</el-button>
              <el-button
                type="primary"
                plain
                size="small"
                :disabled="autofilling || loading || staging || delivering"
                @click="openRegenerateDialog"
              >按最新配方重新生成</el-button>
            </div>
          </div>
          <div
            v-if="orderId && orderWorkspace"
            class="launch-readiness__slots-bar"
          >
            <span class="launch-readiness__slots-stat">
              本单进度：已就绪 {{ orderWorkspace.readyCount }} / {{ orderWorkspace.quantity }} 份
            </span>
            <div class="launch-readiness__slots-actions">
              <el-button
                v-if="orderWorkspace.slots.length < orderWorkspace.quantity"
                size="small"
                :loading="creatingBlankSlot"
                @click="createBlankOrderSlotInDrawer"
              >+ 空白草稿</el-button>
              <el-button
                size="small"
                text
                type="primary"
                @click="goToOrderWorkspaceFromDrawer"
              >+ 从模板新建 / 切换槽位</el-button>
            </div>
          </div>
        </div>

        <section
          v-if="readiness.designMode !== 'ORDER' && seriesId"
          class="launch-readiness__section"
        >
          <div class="launch-readiness__series-head">
            <div class="launch-readiness__section-title">系列资料（共用）</div>
            <el-button
              size="small"
              type="primary"
              plain
              @click="emit('go-to-series-list')"
            >去发布 / 更新</el-button>
          </div>

          <div class="launch-readiness__series-row">
            <span class="launch-readiness__series-label">食谱名称</span>
            <span class="launch-readiness__series-value">
              {{ draftName || '未命名' }}
            </span>
          </div>

          <div v-if="seriesLoading" class="launch-readiness__series-loading">
            <el-skeleton :rows="2" animated />
          </div>
          <el-alert
            v-else-if="seriesError"
            type="warning"
            :closable="false"
            show-icon
            title="系列资料加载失败"
            :description="seriesError"
          />
          <div v-else-if="seriesReadiness" class="launch-readiness__series">
            <div class="launch-readiness__series-row">
              <span class="launch-readiness__series-label">快速归类</span>
              <span
                class="launch-readiness__series-value"
                :class="seriesTaxonomyReady ? 'is-success' : 'is-danger'"
              >{{ seriesTaxonomyReady ? '✓ 已归类' : '✗ 未归类' }}</span>
            </div>
            <div class="launch-readiness__series-row">
              <span class="launch-readiness__series-label">封面图</span>
              <span
                class="launch-readiness__series-value"
                :class="seriesReadiness.presentation.coverImageUrl ? 'is-success' : 'is-danger'"
              >{{ seriesReadiness.presentation.coverImageUrl ? '✓ 已设置' : '✗ 未设置' }}</span>
            </div>
            <div class="launch-readiness__series-row">
              <span class="launch-readiness__series-label">一句话卖点</span>
              <span
                class="launch-readiness__series-value"
                :class="seriesReadiness.presentation.sellingPoint ? 'is-success' : 'is-danger'"
              >{{ seriesReadiness.presentation.sellingPoint ? '✓ 已设置' : '✗ 未设置' }}</span>
            </div>
            <div class="launch-readiness__series-row">
              <span class="launch-readiness__series-label">封面角标</span>
              <span class="launch-readiness__series-value">
                {{ seriesCoverBadgeText }}
              </span>
            </div>
            <div class="launch-readiness__series-hint">
              名称、归类、封面、卖点和角标都由整条系列共用；这里只读，
              修改请点「去发布 / 更新」。保存后立即对已上线阶段生效。
            </div>
          </div>
        </section>

        <section class="launch-readiness__section">
          <div class="launch-readiness__section-title">概要</div>
          <el-descriptions :column="3" border size="small">
            <el-descriptions-item
              v-for="row in summaryRows"
              :key="row.key"
              :label="row.label"
            >
              <div
                v-if="row.key === 'reportAvailable'"
                class="launch-readiness__report-action"
              >
                <el-button
                  size="small"
                  type="primary"
                  plain
                  :loading="reportLoading"
                  @click="openNutritionReport"
                >{{ reportAction ? reportAction.label : row.value }}</el-button>
              </div>
              <span
                v-else
                class="launch-readiness__summary-value"
                :class="[
                  `is-${row.tone}`,
                  { 'is-clickable': row.key === 'stepCount' }
                ]"
                :title="row.key === 'stepCount' ? '点击展开制作步骤' : undefined"
                @click="onSummaryRowClick(row.key)"
              >{{ row.value }}</span>
            </el-descriptions-item>
          </el-descriptions>
        </section>

        <section
          v-if="readiness.designMode === 'ORDER'"
          class="launch-readiness__section"
        >
          <div class="launch-readiness__section-title">订单展示</div>
          <PresentationPanel
            ref="presentationPanelRef"
            :draft-id="draftId"
            :design-mode="readiness.designMode"
            :is-admin="isAdmin"
            @saved="handlePresentationSaved"
            @dirty-change="(value: boolean) => (presentationDirty = value)"
          />
        </section>

        <section class="launch-readiness__section">
          <el-collapse v-model="stepsExpanded" class="launch-readiness__steps">
            <el-collapse-item name="steps">
              <template #title>
                <div class="launch-readiness__steps-title">
                  <span>制作步骤</span>
                  <el-tag
                    size="small"
                    :type="readiness.summary.stepCount > 0 ? 'success' : 'danger'"
                    effect="plain"
                  >
                    {{ readiness.summary.stepCount > 0
                      ? `${readiness.summary.stepCount} 步`
                      : '未设置' }}
                  </el-tag>
                  <span class="launch-readiness__steps-hint">
                    直接在这里编辑、保存，不需要再打开另一个弹窗
                  </span>
                </div>
              </template>
              <ProductionStepsEditor
                ref="stepsEditorRef"
                :draft-id="draftId"
                @saved="handleStepsSaved"
                @dirty-change="(value: boolean) => (stepsDirty = value)"
              />
            </el-collapse-item>
          </el-collapse>
        </section>

        <section class="launch-readiness__section">
          <div class="launch-readiness__section-title">
            已通过
            <span class="launch-readiness__count">{{ passedChecks.length }}</span>
          </div>
          <div v-if="passedChecks.length" class="launch-readiness__passed">
            <div
              v-for="check in passedChecks"
              :key="check.code"
              class="launch-passed"
            >
              <el-icon class="is-success"><CircleCheckFilled /></el-icon>
              <span>{{ check.label }}</span>
              <el-tag
                size="small"
                type="info"
                effect="plain"
                class="launch-passed__scope"
              >{{ check.scopeLabel }}</el-tag>
            </div>
          </div>
          <div v-else class="launch-readiness__clear">
            暂无已通过项
          </div>
        </section>

        <section class="launch-readiness__section">
          <div class="launch-readiness__section-title">
            阻断项
            <span class="launch-readiness__count">{{ readiness.blockers.length }}</span>
          </div>
          <div
            v-if="readiness.blockers.length"
            class="launch-readiness__groups"
          >
            <div
              v-for="group in blockerGroups"
              :key="`blocker-group-${group.scope}`"
              class="launch-readiness__group"
            >
              <div class="launch-readiness__group-title">
                <el-tag size="small" effect="plain">{{ group.label }}</el-tag>
                <span class="launch-readiness__group-count">
                  {{ group.issues.length }} 项
                </span>
              </div>
              <div class="launch-readiness__issues">
                <div
                  v-for="(blocker, index) in group.issues"
                  :key="`${blocker.code}-${blocker.itemId || index}`"
                  class="launch-issue launch-issue--blocker"
                >
                  <div class="launch-issue__message">
                    <el-icon class="launch-issue__icon"><CircleCloseFilled /></el-icon>
                    <span>{{ blocker.message }}</span>
                  </div>
                  <div class="launch-issue__hints">
                    <el-tag
                      v-if="launchIssueFieldLabel(blocker.field)"
                      size="small"
                      type="danger"
                      effect="plain"
                      :title="blocker.field"
                    >字段：{{ launchIssueFieldLabel(blocker.field) }}</el-tag>
                    <el-tag
                      v-if="launchIssueItemLabel(blocker.itemId)"
                      size="small"
                      type="info"
                      effect="plain"
                      :title="blocker.itemId"
                    >{{ launchIssueItemLabel(blocker.itemId) }}</el-tag>
                    <span class="launch-issue__code">{{ blocker.code }}</span>
                  </div>
                </div>
              </div>
            </div>
          </div>
          <div v-else class="launch-readiness__clear">
            <el-icon class="is-success"><CircleCheckFilled /></el-icon>
            没有阻断项
          </div>
        </section>

        <section class="launch-readiness__section">
          <div class="launch-readiness__section-title">
            提醒项
            <span class="launch-readiness__count">{{ readiness.warnings.length }}</span>
          </div>
          <div
            v-if="readiness.warnings.length"
            class="launch-readiness__groups"
          >
            <div
              v-for="group in warningGroups"
              :key="`warning-group-${group.scope}`"
              class="launch-readiness__group"
            >
              <div class="launch-readiness__group-title">
                <el-tag
                  size="small"
                  type="warning"
                  effect="plain"
                >{{ group.label }}</el-tag>
                <span class="launch-readiness__group-count">
                  {{ group.issues.length }} 项
                </span>
              </div>
              <div class="launch-readiness__issues">
                <div
                  v-for="(warning, index) in group.issues"
                  :key="`${warning.code}-${warning.itemId || index}`"
                  class="launch-issue launch-issue--warning"
                >
                  <div class="launch-issue__message">
                    <el-icon class="launch-issue__icon"><WarningFilled /></el-icon>
                    <span>{{ warning.message }}</span>
                  </div>
                  <div class="launch-issue__hints">
                    <el-tag
                      v-if="launchIssueFieldLabel(warning.field)"
                      size="small"
                      type="warning"
                      effect="plain"
                      :title="warning.field"
                    >字段：{{ launchIssueFieldLabel(warning.field) }}</el-tag>
                    <el-tag
                      v-if="launchIssueItemLabel(warning.itemId)"
                      size="small"
                      type="info"
                      effect="plain"
                      :title="warning.itemId"
                    >{{ launchIssueItemLabel(warning.itemId) }}</el-tag>
                    <span class="launch-issue__code">{{ warning.code }}</span>
                  </div>
                </div>
              </div>
            </div>
          </div>
          <div v-else class="launch-readiness__clear">
            <el-icon class="is-success"><CircleCheckFilled /></el-icon>
            没有提醒项
          </div>
        </section>

        <div
          v-if="readiness.designMode === 'ORDER'"
          class="launch-readiness__publish launch-readiness__publish--column"
        >
          <div
            v-if="needsReviewNote && !isSlotDelivered"
            class="launch-readiness__review-box"
          >
            <div class="launch-readiness__review-label">
              未完全合规 · 人工审核备注 <span class="is-required">*</span>
            </div>
            <el-input
              v-model="manualReviewNote"
              type="textarea"
              :rows="2"
              maxlength="400"
              show-word-limit
              placeholder="当前配方未完全合规或含待核实项，入仓或交付前请人工填写审核说明"
            />
          </div>
          <!--
            售后改稿（2026-11-24）：改完就地交付，不再要求回售后待办
            再点一次「重新交付并完成」。按钮一次做完 定版 → 交付 → 结单。
          -->
          <template v-if="isSlotDelivered">
            <div class="launch-readiness__publish-hint">
              这一份已经交付给顾客了。如需再改，请从订单详情的「代客发起调整」
              重新打开改稿，改完再交付。
            </div>
          </template>
          <template v-else-if="isAftersaleRedelivery">
            <div class="launch-readiness__publish-row">
              <div class="launch-readiness__publish-hint">
                这是售后改稿：点一次就把当前配方交付给顾客，并把这条售后标记完成；
                顾客会收到一条新的交付通知。
              </div>
              <el-button
                type="success"
                :loading="redelivering"
                :disabled="!canStageOrder"
                @click="redeliverToCustomer"
              >重新交付给顾客</el-button>
            </div>
          </template>
          <template v-else>
            <div class="launch-readiness__publish-row">
              <div class="launch-readiness__publish-hint">
                单份可先「加入本单待提交」；本单全部就绪时点「入仓并直接交付」可直接完成交付。
              </div>
              <div class="launch-readiness__publish-actions">
                <el-button
                  plain
                  type="success"
                  :loading="staging"
                  :disabled="!canStageOrder || delivering"
                  @click="stageOrder"
                >加入本单待提交</el-button>
                <el-button
                  type="success"
                  :loading="delivering"
                  :disabled="!canDeliverOrder"
                  @click="stageAndDeliverOrder"
                >入仓并直接交付</el-button>
              </div>
            </div>
          </template>
        </div>

        <div
          v-if="readiness.designMode !== 'ORDER'"
          class="launch-readiness__publish"
        >
          <div class="launch-readiness__publish-hint">
            单阶段入仓不会直接上橱窗；系列齐套后到系列卡片统一发布。
          </div>
          <el-button
            type="primary"
            :loading="publishing"
            :disabled="!canPublishStage"
            @click="publishStageToWarehouse"
          >保存到系列仓库</el-button>
        </div>

        <p class="launch-readiness__footer-note">
          检查的是服务器上已保存的版本；刚修改过的内容请等保存完成后再点「刷新检查」。
        </p>
      </div>
    </div>
  </el-drawer>

  <!--
    营养报告（2026-10-22）：在上线检查里生成 / 查看，不跳转路由。
    报告由后端按发布口径生成并持久化，这里只负责展示与过期提示。
  -->
  <NutritionReportDrawer
    v-model="reportDrawerVisible"
    :snapshot="reportSnapshot"
    :loading="reportLoading"
    :error="reportError"
    @retry="retryNutritionReport"
  />

  <el-dialog
    v-model="regenerateDialogVisible"
    title="按最新配方重新生成"
    width="460px"
    append-to-body
    :close-on-click-modal="!autofilling"
  >
    <div class="wrapup-regen-body">
      <p class="wrapup-regen-tip">
        将根据当前已保存的最新原料明细，重新生成并覆盖以下勾选项目；未勾选的项目将保留您现有的内容。
      </p>
      <el-checkbox-group v-model="regenerateFields" class="wrapup-regen-list">
        <el-checkbox value="name" class="wrapup-regen-item">
          <span class="wrapup-regen-item__title">定制命名</span>
          <span class="wrapup-regen-item__desc">按最新主蛋白与辅材重新拟定食谱名称</span>
        </el-checkbox>
        <el-checkbox value="productionSteps" class="wrapup-regen-item">
          <span class="wrapup-regen-item__title">制作步骤</span>
          <span class="wrapup-regen-item__desc">按最新原料、克重与预处理方式重写步骤</span>
        </el-checkbox>
        <el-checkbox value="designRationale" class="wrapup-regen-item">
          <span class="wrapup-regen-item__title">设计思路</span>
          <span class="wrapup-regen-item__desc">按最新食材搭配与补剂方案重写说明</span>
        </el-checkbox>
        <el-checkbox value="coverImage" class="wrapup-regen-item">
          <span class="wrapup-regen-item__title">AI 封面图</span>
          <span class="wrapup-regen-item__desc">按最新原料生成 1 张封面并直接替换保存</span>
        </el-checkbox>
      </el-checkbox-group>
    </div>
    <template #footer>
      <el-button :disabled="autofilling" @click="regenerateDialogVisible = false">取消</el-button>
      <el-button
        type="primary"
        :loading="autofilling"
        :disabled="regenerateFields.length === 0 || autofilling"
        @click="confirmRegenerateWrapup"
      >确认重新生成</el-button>
    </template>
  </el-dialog>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import {
  CircleCheckFilled,
  CircleCloseFilled,
  Refresh,
  WarningFilled
} from '@element-plus/icons-vue'
import { recipeDesignerApi } from '@/api/recipeDesigner'
import AiNameField from './AiNameField.vue'
import { useUserStore } from '@/store/user'
import { orderRecipeDesignApi } from '@/api/orderRecipeDesign'
import { customRecipeApi } from '@/api/customRecipe'
import ProductionStepsEditor from './ProductionStepsEditor.vue'
import NutritionReportDrawer from './NutritionReportDrawer.vue'
import PresentationPanel from './PresentationPanel.vue'
import type { OrderDesignWorkspace } from '@/types/orderRecipeDesign'
import type {
  DraftLaunchReadiness,
  DraftNutritionReportEnvelope,
  SeriesReleaseReadiness
} from '@/types/recipeDesigner'
import {
  buildLaunchPassedChecks,
  buildLaunchSummaryRows,
  groupLaunchReadinessIssues,
  launchIssueFieldLabel,
  launchIssueItemLabel,
  launchReadinessModeLabel,
  launchReadinessModeNote,
  launchReadinessStatusLabel,
  launchReadinessStatusSummary
} from '@/utils/recipeDesigner/launchReadiness'
import { resolveNutritionReportAction } from '@/utils/recipeDesigner/nutritionReport'

const props = defineProps<{
  modelValue: boolean
  draftId: string
  draftName?: string
  orderId?: string
  designId?: string
  seriesId?: string
  /**
   * 本单进行中的调整单 id（2026-11-24）。
   *
   * 有值 = 这次是在给售后改稿：交付按钮换成「重新交付给顾客」，
   * 点一次就交付并结单。空值 = 普通设计流程，行为不变。
   */
  aftersaleId?: string
  /** 本单槽位当前状态（EDITING / READY / DELIVERED）；已交付时不给入仓按钮 */
  slotStatus?: string
}>()

const emit = defineEmits<{
  (e: 'update:modelValue', value: boolean): void
  (e: 'published'): void
  (e: 'staged'): void
  (e: 'delivered'): void
  (e: 'name-updated', name: string): void
  (e: 'open-order-slot', payload: { draftId: string; designId: string }): void
  (e: 'go-to-order-workspace'): void
  (e: 'redelivered'): void
  (e: 'go-to-series-list'): void
}>()

const visible = computed({
  get: () => props.modelValue,
  set: (value: boolean) => emit('update:modelValue', value)
})

/** 名称草稿：订单定制在这里改名；采用候选或失焦即写库 */
const nameDraft = ref('')

// 抽屉打开或切换草稿时，把当前名称灌进草稿值
watch(
  () => props.draftName,
  (value) => {
    nameDraft.value = value ?? ''
  },
  { immediate: true }
)

const loading = ref(false)
const error = ref('')
const readiness = ref<DraftLaunchReadiness | null>(null)
/** 系列门面资料：与草稿检查分开加载，失败不阻塞阶段检查 */
const seriesReadiness = ref<SeriesReleaseReadiness | null>(null)
const seriesLoading = ref(false)
const seriesError = ref('')
const stepsExpanded = ref<string[]>([])
const stepsDirty = ref(false)
const publishing = ref(false)
const staging = ref(false)
const delivering = ref(false)
type OrderWrapupField = 'name' | 'productionSteps' | 'designRationale' | 'coverImage'
const ALL_WRAPUP_FIELDS: OrderWrapupField[] = [
  'name',
  'productionSteps',
  'designRationale',
  'coverImage'
]

const autofilling = ref(false)
const regenerateDialogVisible = ref(false)
const regenerateFields = ref<OrderWrapupField[]>([...ALL_WRAPUP_FIELDS])
const creatingBlankSlot = ref(false)
const manualReviewNote = ref('')
const orderWorkspace = ref<OrderDesignWorkspace | null>(null)
const presentationPanelRef = ref<InstanceType<typeof PresentationPanel> | null>(null)
const stepsEditorRef = ref<InstanceType<typeof ProductionStepsEditor> | null>(null)
/** 售后改稿「重新交付给顾客」正在进行（2026-11-24） */
const redelivering = ref(false)
const userStore = useUserStore()
const isAdmin = computed(() => userStore.userInfo?.role === 'ADMIN')
const presentationDirty = ref(false)

const reportDrawerVisible = ref(false)
const reportSnapshot = ref<DraftNutritionReportEnvelope | null>(null)
const reportLoading = ref(false)
const reportError = ref('')

/** 只认最后一次请求，避免关闭 / 重复刷新时的旧响应覆盖新状态 */
let requestSeq = 0
/** 系列资料单独计数，失败 / 旧响应不影响草稿上线检查 */
let seriesRequestSeq = 0
/** 营养报告独立计数，生成 / 查看失败时不干扰上线检查本身 */
let reportRequestSeq = 0

const summaryRows = computed(() =>
  readiness.value ? buildLaunchSummaryRows(readiness.value.summary) : []
)

/** 封面角标只读展示：空值明确提示「封面左下角为空」 */
const seriesCoverBadgeText = computed(() => {
  const badges = (seriesReadiness.value?.presentation.coverBadges ?? [])
    .map((badge) => String(badge ?? '').trim())
    .filter(Boolean)
  return badges.length > 0
    ? badges.join(' · ')
    : '未设置（封面左下角为空）'
})

/**
 * 整系列归类状态（只读）。
 * 归类已不在阶段门槛里检查，但上线检查仍要告诉人「系列还差什么」；
 * 真正的编辑入口在「发布 / 更新」的快速归类。
 */
const seriesTaxonomyReady = computed(
  () =>
    !(seriesReadiness.value?.blockers ?? []).some(
      (blocker) => blocker.code === 'TAXONOMY_REQUIRED'
    )
)

/** 概要里的「完整营养报告」不是纯文本，而是按报告状态给出的动作 */
const reportAction = computed(() =>
  readiness.value
    ? resolveNutritionReportAction(readiness.value.summary)
    : null
)

const canStageOrder = computed(
  () =>
    Boolean(readiness.value?.ready) &&
    !presentationDirty.value &&
    !stepsDirty.value &&
    !staging.value &&
    !delivering.value &&
    !redelivering.value &&
    isAdmin.value &&
    Boolean(props.orderId && props.designId)
)

const canDeliverOrder = computed(
  () =>
    Boolean(readiness.value?.ready) &&
    !staging.value &&
    !delivering.value &&
    !redelivering.value &&
    isAdmin.value &&
    Boolean(props.orderId && props.designId)
)

const needsReviewNote = computed(() =>
  Boolean(
    readiness.value?.warnings.some((warning) => warning.code === 'REVIEW_REQUIRED')
  )
)

/** 这次是售后改稿吗：只有带调整单 id 时才换成「重新交付给顾客」 */
const isAftersaleRedelivery = computed(() => Boolean(props.aftersaleId))

/** 这一份已经交付：不再提供入仓按钮（点了后端也只会报错） */
const isSlotDelivered = computed(
  () => String(props.slotStatus ?? '').toUpperCase() === 'DELIVERED'
)

const canPublishStage = computed(
  () =>
    Boolean(readiness.value?.ready) &&
    !presentationDirty.value &&
    !stepsDirty.value &&
    !publishing.value &&
    isAdmin.value
)

const passedChecks = computed(() =>
  readiness.value ? buildLaunchPassedChecks(readiness.value) : []
)

/** 阻断 / 提醒都按归属分组：共用 / 展示资料 / 产品线或订单 */
const blockerGroups = computed(() =>
  readiness.value
    ? groupLaunchReadinessIssues(
        readiness.value.blockers,
        readiness.value.designMode
      )
    : []
)

const warningGroups = computed(() =>
  readiness.value
    ? groupLaunchReadinessIssues(
        readiness.value.warnings,
        readiness.value.designMode
      )
    : []
)

async function loadReadiness(): Promise<void> {
  if (!props.draftId) {
    readiness.value = null
    error.value = '缺少草稿 id，无法执行上线检查'
    return
  }

  const seq = ++requestSeq
  loading.value = true
  error.value = ''
  try {
    const result = await recipeDesignerApi.getDraftLaunchReadiness(props.draftId)
    if (seq !== requestSeq) return
    readiness.value = result
    if (result.summary.stepCount === 0) {
      stepsExpanded.value = ['steps']
    }
  } catch {
    if (seq !== requestSeq) return
    // 错误提示已由 API 拦截器统一弹出，这里只保留可重试的内联状态
    readiness.value = null
    error.value = '上线检查加载失败，请稍后重试'
  } finally {
    if (seq === requestSeq) {
      loading.value = false
    }
  }
}


async function loadSeriesReadiness(): Promise<void> {
  if (!props.seriesId || props.orderId) {
    seriesReadiness.value = null
    seriesLoading.value = false
    seriesError.value = ''
    return
  }

  const seq = ++seriesRequestSeq
  seriesLoading.value = true
  seriesError.value = ''
  try {
    const result = await recipeDesignerApi.getSeriesReleaseReadiness(props.seriesId)
    if (seq !== seriesRequestSeq) return
    seriesReadiness.value = result
  } catch {
    if (seq !== seriesRequestSeq) return
    // 系列资料加载失败只在区块内提示，不影响阶段检查本身
    seriesReadiness.value = null
    seriesError.value = '系列资料加载失败，请稍后重试'
  } finally {
    if (seq === seriesRequestSeq) {
      seriesLoading.value = false
    }
  }
}

function onSummaryRowClick(key: string): void {
  if (key === 'stepCount') {
    stepsExpanded.value = ['steps']
  }
}

async function handleStepsSaved(): Promise<void> {
  stepsDirty.value = false
  await loadReadiness()
}

/** 展示资料保存成功后立即重拉上线检查，阻断项 / 已通过项同步更新 */
async function handlePresentationSaved(): Promise<void> {
  presentationDirty.value = false
  await loadReadiness()
}

/**
 * 打开营养报告：
 *  - 已保存且未过期 → GET 读回，直接查看；
 *  - 没生成过 / 已过期 → POST 生成，成功后刷新上线检查概要。
 *
 * 生成失败（后端 400）与读取失败都留在报告抽屉里重试，不关闭上线检查。
 */
async function openNutritionReport(): Promise<void> {
  if (!props.draftId || !readiness.value) return

  const action = resolveNutritionReportAction(readiness.value.summary)
  const needsGenerate = action.kind !== 'view'
  const seq = ++reportRequestSeq

  reportSnapshot.value = null
  reportError.value = ''
  reportLoading.value = true
  reportDrawerVisible.value = true

  try {
    const snapshot = needsGenerate
      ? await recipeDesignerApi.generateDraftNutritionReport(props.draftId)
      : await recipeDesignerApi.getDraftNutritionReport(props.draftId)
    if (seq !== reportRequestSeq) return
    reportSnapshot.value = snapshot
    if (needsGenerate) {
      // 生成后 revision 变了：重新拉上线检查，概要里的动作会切成「查看营养报告」
      await loadReadiness()
    }
  } catch {
    if (seq !== reportRequestSeq) return
    // 错误提示已由 API 拦截器统一弹出，这里只保留可重试的内联状态
    reportError.value = needsGenerate
      ? '营养报告生成失败，请稍后重试'
      : '营养报告加载失败，请稍后重试'
  } finally {
    if (seq === reportRequestSeq) {
      reportLoading.value = false
    }
  }
}

async function retryNutritionReport(): Promise<void> {
  await openNutritionReport()
}

/**
 * 定版：把当前草稿加入本单待提交（不弹确认、不提示成功）。
 *
 * 售后改稿的「重新交付」也要先走这一步 —— 交付取的是**入仓那一版**，
 * 少了它顾客拿到的还是旧配方。返回 true 表示当前版本已经就绪。
 */
async function stageCurrentDraft(): Promise<boolean> {
  if (!canStageOrder.value || !props.orderId || !props.designId) {
    ElMessage.warning('上线检查未通过或本单信息不完整，暂时不能加入待提交')
    return false
  }
  let reviewNote: string | undefined
  const resolved = await resolveManualReviewNoteForOrder('继续')
  if (!resolved.ok) return false
  reviewNote = resolved.reviewNote
  staging.value = true
  try {
    await orderRecipeDesignApi.markReady(
      props.orderId,
      props.designId,
      reviewNote
    )
    return true
  } catch {
    // API 拦截器提示
    return false
  } finally {
    staging.value = false
  }
}

async function loadOrderWorkspaceInDrawer(): Promise<void> {
  if (!props.orderId) {
    orderWorkspace.value = null
    return
  }
  try {
    orderWorkspace.value = await orderRecipeDesignApi.getWorkspace(props.orderId)
  } catch {
    orderWorkspace.value = null
  }
}

async function runOrderWrapup(options: {
  overwrite: boolean
  fields: OrderWrapupField[]
}): Promise<boolean> {
  if (!props.draftId || autofilling.value) return false
  autofilling.value = true
  try {
    const result = await recipeDesignerApi.autofillOrderWrapup(props.draftId, {
      overwrite: options.overwrite,
      fields: options.fields
    })
    if (result.name) {
      nameDraft.value = result.name
      if (result.filledFields.includes('name')) {
        emit('name-updated', result.name)
      }
    }
    await Promise.all([
      presentationPanelRef.value?.reload?.(),
      stepsEditorRef.value?.reload?.(),
      loadReadiness()
    ])
    const labels: Record<string, string> = {
      name: '定制命名',
      productionSteps: '制作步骤',
      designRationale: '设计思路',
      coverImage: 'AI 封面图'
    }
    if (result.filledFields.length > 0) {
      ElMessage.success(
        `${options.overwrite ? '已按最新配方重新生成' : '已一键补齐'}：${result.filledFields
          .map((f) => labels[f] ?? f)
          .join('、')}`
      )
    } else if (result.errors.length === 0) {
      ElMessage.info(
        '命名、步骤、设计思路与封面图均已填写；如调整过配方，可点「按最新配方重新生成」'
      )
    }
    if (result.errors.length > 0) {
      ElMessage.warning(
        result.errors
          .map((e) => `${labels[e.field] ?? e.field}：${e.message}`)
          .join('；')
      )
    }
    return true
  } catch {
    // 拦截器已提示
    return false
  } finally {
    autofilling.value = false
  }
}

async function handleAutofillWrapup(): Promise<void> {
  await runOrderWrapup({
    overwrite: false,
    fields: [...ALL_WRAPUP_FIELDS]
  })
}

function openRegenerateDialog(): void {
  regenerateFields.value = [...ALL_WRAPUP_FIELDS]
  regenerateDialogVisible.value = true
}

async function confirmRegenerateWrapup(): Promise<void> {
  if (regenerateFields.value.length === 0) return
  const ok = await runOrderWrapup({
    overwrite: true,
    fields: [...regenerateFields.value]
  })
  if (ok) {
    regenerateDialogVisible.value = false
  }
}

async function createBlankOrderSlotInDrawer(): Promise<void> {
  if (!props.orderId || creatingBlankSlot.value) return
  creatingBlankSlot.value = true
  try {
    const created = await orderRecipeDesignApi.createBlank(props.orderId)
    ElMessage.success('已新增空白草稿，正在打开')
    emit('update:modelValue', false)
    emit('open-order-slot', {
      draftId: created.draftId,
      designId: created.designId
    })
  } catch {
    // 拦截器提示
  } finally {
    creatingBlankSlot.value = false
  }
}

function goToOrderWorkspaceFromDrawer(): void {
  if (!props.orderId) return
  emit('update:modelValue', false)
  emit('go-to-order-workspace')
}

async function flushPendingWrapupEdits(): Promise<boolean> {
  if (presentationDirty.value) {
    await presentationPanelRef.value?.save?.()
    if (presentationDirty.value) return false
  }
  if (stepsDirty.value) {
    await stepsEditorRef.value?.save?.()
    if (stepsDirty.value) return false
  }
  return true
}

async function resolveManualReviewNoteForOrder(
  confirmText = '继续'
): Promise<{ ok: true; reviewNote?: string } | { ok: false }> {
  if (!needsReviewNote.value) {
    return { ok: true, reviewNote: undefined }
  }
  const inlineNote = manualReviewNote.value.trim()
  if (inlineNote) {
    return { ok: true, reviewNote: inlineNote }
  }
  try {
    const result = await ElMessageBox.prompt(
      '配方未完全合规，请填写审核说明',
      '审核说明',
      {
        confirmButtonText: confirmText,
        cancelButtonText: '取消',
        inputType: 'textarea',
        inputValidator: (value) =>
          Boolean(String(value ?? '').trim()) || '审核说明不能为空'
      }
    )
    const note = String(result.value ?? '').trim()
    manualReviewNote.value = note
    return { ok: true, reviewNote: note }
  } catch {
    return { ok: false }
  }
}

async function stageOrder(): Promise<void> {
  if (!readiness.value || readiness.value.designMode !== 'ORDER') return
  if (!canStageOrder.value || !props.orderId || !props.designId) {
    ElMessage.warning('上线检查未通过或本单信息不完整，暂时不能加入待提交')
    return
  }
  try {
    await ElMessageBox.confirm(
      `确认把「${props.draftName || '当前设计'}」加入本单待提交吗？加入后顾客还看不到，管理员最终提交时才交付。`,
      '加入本单待提交',
      { type: 'warning', confirmButtonText: '加入待提交', cancelButtonText: '取消' }
    )
  } catch {
    return
  }
  if (await stageCurrentDraft()) {
    ElMessage.success('已加入本单待提交')
    // 普通流程：加入待提交后回工作台继续下一份 / 最终提交
    emit('staged')
  }
}

async function stageAndDeliverOrder(): Promise<void> {
  if (!readiness.value || readiness.value.designMode !== 'ORDER') return
  if (!canDeliverOrder.value || !props.orderId || !props.designId) {
    ElMessage.warning('上线检查未通过或本单信息不完整，暂时不能交付')
    return
  }

  delivering.value = true
  try {
    const flushed = await flushPendingWrapupEdits()
    if (!flushed) {
      ElMessage.warning('请先检查并保存展示资料或制作步骤后再交付')
      return
    }
    const resolved = await resolveManualReviewNoteForOrder('继续交付')
    if (!resolved.ok) return

    try {
      await ElMessageBox.confirm(
        `确认把「${nameDraft.value || props.draftName || '当前设计'}」入仓，并在本单份数齐备时直接交付给顾客吗？`,
        '入仓并直接交付',
        {
          type: 'warning',
          confirmButtonText: '确认入仓并交付',
          cancelButtonText: '取消'
        }
      )
    } catch {
      return
    }

    const res = await recipeDesignerApi.stageAndDeliverOrderDesign(
      props.orderId,
      props.designId,
      { reviewNote: resolved.reviewNote, deliver: true }
    )
    if (res.delivered) {
      ElMessage.success('已入仓并直接交付给顾客')
      emit('delivered')
    } else {
      ElMessage.success(res.message || '已加入本单待提交，等待其余份数齐备后整批交付')
      await loadOrderWorkspaceInDrawer()
      emit('staged')
    }
  } catch {
    // 拦截器提示
  } finally {
    delivering.value = false
  }
}

/**
 * 售后改稿：一键重新交付给顾客（2026-11-24）。
 *
 * 顺序不能反：先定版（markReady），再让后端按入仓那一版重新生成交付快照。
 * 只确认一次 —— 给顾客的处理说明由后端用默认话术生成（带上下单时写的
 * 调整说明），不再让处理人每次再改一遍。
 */
async function redeliverToCustomer(): Promise<void> {
  if (!props.aftersaleId) return
  if (!readiness.value || readiness.value.designMode !== 'ORDER') return
  if (!canStageOrder.value || !props.orderId || !props.designId) {
    ElMessage.warning('上线检查未通过或本单信息不完整，暂时不能交付')
    return
  }
  try {
    await ElMessageBox.confirm(
      `确认把「${props.draftName || '当前设计'}」交付给顾客吗？顾客会收到一条新的交付通知，这条售后会同时标记完成。`,
      '重新交付给顾客',
      {
        type: 'warning',
        confirmButtonText: '确认交付',
        cancelButtonText: '再看看',
      }
    )
  } catch {
    return
  }

  try {
    /**
     * 先定版再进入「交付中」：`canStageOrder` 会把 `redelivering` 算进去，
     * 先置 true 会让 `stageCurrentDraft` 自己把自己挡在门外。
     */
    if (!(await stageCurrentDraft())) return
    redelivering.value = true
    const result = await customRecipeApi.redeliverAftersaleRevision(
      props.aftersaleId
    )
    if (result.resolved) {
      ElMessage.success(
        `已重新交付给顾客（第 ${result.version} 版），售后已完成`
      )
    } else {
      ElMessage.warning(
        '已交付给顾客，但售后单没自动结掉，请到「售后与退款 → 售后待办」点「处理完成」'
      )
    }
    // 先刷新检查结果，再让父页面关抽屉、刷新本单状态
    await loadReadiness()
    emit('redelivered')
  } catch {
    // API 拦截器提示
  } finally {
    redelivering.value = false
  }
}

async function publishStageToWarehouse(): Promise<void> {
  if (!readiness.value || readiness.value.designMode === 'ORDER') return
  if (!readiness.value.ready) {
    ElMessage.warning('上线检查未通过，暂时不能入仓')
    return
  }
  if (!isAdmin.value) {
    ElMessage.warning('仅管理员可以保存到系列仓库')
    return
  }
  const name = String(props.draftName ?? '').trim()
  if (!name) {
    ElMessage.warning('请先填写系列名称')
    return
  }
  let reviewNote: string | undefined
  if (readiness.value.warnings.some((item) => item.code === 'REVIEW_REQUIRED')) {
    try {
      const result = await ElMessageBox.prompt('配方未完全合规，请填写审核说明', '审核说明', {
        confirmButtonText: '继续入仓',
        cancelButtonText: '取消',
        inputType: 'textarea',
        inputValidator: (value) => Boolean(String(value ?? '').trim()) || '审核说明不能为空'
      })
      reviewNote = String(result.value ?? '').trim()
    } catch {
      return
    }
  } else {
    try {
      await ElMessageBox.confirm(
        '确认把当前生命阶段保存到系列仓库？保存后不会直接上橱窗，需等系列齐套后统一发布。',
        '保存到系列仓库',
        {
          type: 'info',
          confirmButtonText: '确认入仓',
          cancelButtonText: '取消'
        }
      )
    } catch {
      return
    }
  }
  publishing.value = true
  try {
    await recipeDesignerApi.publishDraft(props.draftId, { name, reviewNote })
    ElMessage.success('已保存到系列仓库，等待系列齐套')
    emit('published')
  } catch {
    // API 拦截器已提示
  } finally {
    publishing.value = false
  }
}

async function handleBeforeClose(done: () => void): Promise<void> {
  if (!stepsDirty.value && !presentationDirty.value) {
    done()
    return
  }

  const dirtySections = [
    presentationDirty.value ? '产品展示' : '',
    stepsDirty.value ? '制作步骤' : ''
  ].filter(Boolean)
  try {
    await ElMessageBox.confirm(
      `${dirtySections.join('、')}还有未保存的修改，关闭会丢失这些修改。确定关闭吗？`,
      '有未保存的修改',
      {
        type: 'warning',
        confirmButtonText: '放弃修改并关闭',
        cancelButtonText: '继续编辑'
      }
    )
    stepsDirty.value = false
    presentationDirty.value = false
    done()
  } catch {
    // 留在抽屉里继续编辑
  }
}

watch(
  () => [props.modelValue, props.draftId, props.seriesId, props.orderId] as const,
  ([open, draftId]) => {
    if (!open) {
      // 关闭后到达的响应不再写回，避免下次打开先闪一眼旧结果
      requestSeq += 1
      seriesRequestSeq += 1
      loading.value = false
      seriesLoading.value = false
      seriesReadiness.value = null
      seriesError.value = ''
      stepsDirty.value = false
      presentationDirty.value = false
      reportRequestSeq += 1
      reportDrawerVisible.value = false
      reportLoading.value = false
      reportSnapshot.value = null
      reportError.value = ''
      return
    }
    readiness.value = null
    seriesReadiness.value = null
    error.value = ''
    seriesError.value = ''
    seriesLoading.value = false
    stepsDirty.value = false
    presentationDirty.value = false
    reportSnapshot.value = null
    reportError.value = ''
    manualReviewNote.value = ''
    orderWorkspace.value = null
    if (!draftId) {
      error.value = '缺少草稿 id，无法执行上线检查'
      return
    }
    // 草稿门槛与系列门面互不依赖：并行拉取，系列失败不阻塞阶段检查
    void loadReadiness()
    void loadSeriesReadiness()
    void loadOrderWorkspaceInDrawer()
  },
  { immediate: true }
)
</script>

<style scoped>
.launch-readiness__heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  width: 100%;
}

.launch-readiness__heading-text {
  display: flex;
  align-items: baseline;
  gap: 10px;
  min-width: 0;
}

.launch-readiness__title {
  font-size: 16px;
  font-weight: 600;
  color: #303133;
}

.launch-readiness__subtitle {
  font-size: 12px;
  color: #909399;
}

.launch-readiness {
  display: flex;
  flex-direction: column;
  gap: 16px;
  min-height: 100%;
}

.launch-readiness__toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.launch-readiness__meta {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.launch-readiness__draft {
  font-size: 12px;
  color: #909399;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.launch-readiness__mode-note :deep(.el-alert__title) {
  font-size: 12px;
  line-height: 1.6;
}

.launch-readiness__loading {
  padding: 8px 0;
}

.launch-readiness__error {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 12px;
}

.launch-readiness__content {
  display: flex;
  flex-direction: column;
  gap: 18px;
  min-height: 200px;
}

.launch-readiness__overview {
  display: flex;
  align-items: center;
  gap: 12px;
  border-radius: 8px;
  padding: 14px 16px;
  border: 1px solid #e4e7ed;
  background: #f5f7fa;
}

.launch-readiness__overview.is-ready {
  border-color: #b3e19d;
  background: #f0f9eb;
}

.launch-readiness__overview.is-blocked {
  border-color: #f3d19e;
  background: #fdf6ec;
}

.launch-readiness__overview-icon {
  font-size: 28px;
  flex-shrink: 0;
}

.is-ready .launch-readiness__overview-icon {
  color: #67c23a;
}

.is-blocked .launch-readiness__overview-icon {
  color: #e6a23c;
}

.launch-readiness__overview-title {
  font-size: 14px;
  font-weight: 600;
  color: #303133;
}

.launch-readiness__overview-sub {
  margin-top: 4px;
  font-size: 12px;
  color: #909399;
}

.launch-readiness__series-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.launch-readiness__series-loading {
  padding: 4px 0;
}

.launch-readiness__series {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 12px 14px;
  border: 1px solid #e4e7ed;
  border-radius: 8px;
  background: #fafafa;
}

.launch-readiness__series-row {
  display: flex;
  align-items: baseline;
  gap: 12px;
  font-size: 13px;
}

.launch-readiness__series-label {
  flex-shrink: 0;
  width: 84px;
  color: #909399;
}

.launch-readiness__series-value {
  color: #303133;
}

.launch-readiness__series-value.is-success {
  color: #529b2e;
  font-weight: 600;
}

.launch-readiness__series-value.is-danger {
  color: #f56c6c;
  font-weight: 600;
}

.launch-readiness__series-hint {
  font-size: 12px;
  line-height: 1.6;
  color: #909399;
}

.launch-readiness__section {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.launch-readiness__section-title {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 14px;
  font-weight: 600;
  color: #303133;
}

.launch-readiness__count {
  min-width: 20px;
  padding: 0 6px;
  border-radius: 10px;
  background: #f0f2f5;
  color: #606266;
  font-size: 12px;
  font-weight: 500;
  text-align: center;
}

.launch-readiness__summary-value.is-success {
  color: #67c23a;
  font-weight: 600;
}

.launch-readiness__summary-value.is-danger {
  color: #f56c6c;
  font-weight: 600;
}

.launch-readiness__report-action {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 24px;
}

.launch-readiness__issues {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.launch-readiness__groups {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.launch-readiness__group {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.launch-readiness__group-title {
  display: flex;
  align-items: center;
  gap: 8px;
}

.launch-readiness__group-count {
  font-size: 12px;
  color: #909399;
}

.launch-issue {
  border: 1px solid #e4e7ed;
  border-radius: 8px;
  padding: 10px 12px;
  background: #fff;
}

.launch-issue--blocker {
  border-left: 3px solid #f56c6c;
}

.launch-issue--warning {
  border-left: 3px solid #e6a23c;
}

.launch-issue__message {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  font-size: 13px;
  line-height: 1.6;
  color: #303133;
}

.launch-issue__icon {
  flex-shrink: 0;
  margin-top: 2px;
}

.launch-issue--blocker .launch-issue__icon {
  color: #f56c6c;
}

.launch-issue--warning .launch-issue__icon {
  color: #e6a23c;
}

.launch-issue__hints {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 8px;
  padding-left: 20px;
}

.launch-issue__code {
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 11px;
  color: #c0c4cc;
  margin-left: auto;
}

.launch-readiness__clear {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  color: #909399;
}

.launch-readiness__clear .is-success {
  color: #67c23a;
}

.launch-readiness__footer-note {
  margin: 0;
  padding-top: 4px;
  border-top: 1px solid #ebeef5;
  font-size: 12px;
  line-height: 1.6;
  color: #909399;
}

.launch-readiness__steps {
  border-top: 1px solid #ebeef5;
  border-bottom: 1px solid #ebeef5;
}

.launch-readiness__steps-title {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.launch-readiness__steps-title > span:first-child {
  font-size: 14px;
  font-weight: 600;
  color: #303133;
}

.launch-readiness__steps-hint {
  font-size: 12px;
  font-weight: 400;
  color: #909399;
}

.launch-readiness__summary-value.is-clickable {
  cursor: pointer;
  color: #409eff;
  text-decoration: underline;
  text-underline-offset: 2px;
}

.launch-readiness__passed {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px 16px;
}

.launch-passed {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 13px;
  color: #529b2e;
}

.launch-passed .is-success {
  color: #67c23a;
}

.launch-passed__scope {
  margin-left: auto;
}

.launch-readiness__publish {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 12px 14px;
  border: 1px solid #e4e7ed;
  border-radius: 8px;
  background: #fafafa;
}

.launch-readiness__publish-hint {
  font-size: 12px;
  line-height: 1.5;
  color: #909399;
}

.launch-readiness__order-wrapup {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 12px 14px;
  border: 1px solid #d9ecff;
  border-radius: 8px;
  background: #f4f9ff;
}

.launch-readiness__wrapup-row,
.launch-readiness__slots-bar,
.launch-readiness__publish-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}

.launch-readiness__wrapup-title {
  font-size: 13px;
  font-weight: 600;
  color: #303133;
}

.launch-readiness__wrapup-desc,
.launch-readiness__slots-stat {
  font-size: 12px;
  color: #606266;
}

.launch-readiness__slots-bar {
  padding-top: 8px;
  border-top: 1px dashed #c6e2ff;
}

.launch-readiness__slots-actions,
.launch-readiness__publish-actions,
.launch-readiness__wrapup-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.wrapup-regen-body {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.wrapup-regen-tip {
  margin: 0;
  font-size: 12.5px;
  line-height: 1.6;
  color: #606266;
}

.wrapup-regen-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.wrapup-regen-item {
  height: auto;
  margin-right: 0;
  align-items: flex-start;
}

.wrapup-regen-item :deep(.el-checkbox__label) {
  display: flex;
  flex-direction: column;
  gap: 2px;
  white-space: normal;
  line-height: 1.45;
}

.wrapup-regen-item__title {
  font-size: 13px;
  font-weight: 600;
  color: #303133;
}

.wrapup-regen-item__desc {
  font-size: 12px;
  color: #909399;
}

.launch-readiness__publish--column {
  flex-direction: column;
  align-items: stretch;
}

.launch-readiness__review-box {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.launch-readiness__review-label {
  font-size: 12px;
  font-weight: 600;
  color: #e6a23c;
}

.launch-readiness__review-label .is-required {
  color: #f56c6c;
}
</style>
