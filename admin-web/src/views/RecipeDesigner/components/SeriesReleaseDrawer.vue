<template>
  <el-drawer
    v-model="visible"
    size="820px"
    destroy-on-close
    :before-close="handleBeforeClose"
  >
    <template #header>
      <div class="sr-head">
        <div class="sr-head__text">
          <span class="sr-head__title">产品线发布</span>
          <span class="sr-head__sub">{{ headSubtitle }}</span>
        </div>
        <el-tag v-if="loading" size="small" type="info" effect="dark">检查中…</el-tag>
        <el-tag v-else-if="readiness" size="small" :type="statePill.type" effect="plain">
          {{ statePill.label }}
        </el-tag>
        <el-tag v-else-if="error" size="small" type="danger" effect="dark">检查失败</el-tag>
      </div>
    </template>

    <div v-if="loading && !readiness" class="sr-loading">
      <el-skeleton :rows="6" animated />
    </div>

    <div v-else-if="error && !readiness" class="sr-error">
      <el-alert type="error" :closable="false" show-icon title="发布检查加载失败" :description="error" />
      <el-button type="primary" :loading="loading" @click="loadReadiness">重试</el-button>
    </div>

    <div v-else-if="readiness" v-loading="loading" class="sr">
      <!-- 管理员一键 AI 补齐系列展示资料（名称 / 卖点 / 健康标签 / 封面角标 / AI 封面 1 张） -->
      <div v-if="isAdmin" class="sr-ai-bar">
        <span class="sr-ai-bar__title">
          <template v-if="hasMissingReleasePresentation">
            有空缺的系列展示资料，可一次生成（含 1 张 AI 封面）
          </template>
          <template v-else>
            系列展示资料已齐备，可按最新配方重新生成指定项
          </template>
        </span>
        <div class="sr-ai-bar__actions">
          <template v-if="hasMissingReleasePresentation">
            <el-button
              type="primary"
              size="small"
              :loading="autofillingRelease"
              :disabled="loading || publishing || uploading || aiCoverGenerating"
              @click="handleAutofillRelease"
            >✦ AI 一键补齐展示资料</el-button>
            <el-button
              size="small"
              link
              :disabled="autofillingRelease || loading || publishing"
              @click="openRegenerateReleaseDialog"
            >重生成指定项</el-button>
          </template>
          <template v-else>
            <el-button
              type="primary"
              plain
              size="small"
              :loading="autofillingRelease"
              :disabled="loading || publishing || uploading || aiCoverGenerating"
              @click="openRegenerateReleaseDialog"
            >✦ 按最新配方重新生成</el-button>
          </template>
        </div>
      </div>

      <!-- 差什么：只在真有问题时出现，一行说清 -->
      <div v-if="readiness.blockers.length" class="sr-notice">
        <el-icon class="sr-notice__icon"><WarningFilled /></el-icon>
        <span>还差 {{ readiness.blockers.length }} 项：<b>{{ blockerText }}</b></span>
        <span class="sr-link" @click="editing = true">去填写</span>
      </div>

      <div v-if="isTemporaryName" class="sr-notice">
        <el-icon class="sr-notice__icon"><WarningFilled /></el-icon>
        <span>还是临时名称，不能发布：先改成正式名称（最多 12 个字）</span>
        <span class="sr-link" @click="editing = true">去改名</span>
      </div>

      <!-- 这次会上线什么 -->
      <section v-if="changeRows.length" class="sr-sec">
        <h3 class="sr-sec__title">{{ hasLive ? '这次发布会改变顾客看到的内容' : '这次上线包含什么' }}</h3>
        <div v-for="row in changeRows" :key="row.label" class="sr-chg">
          <span class="sr-chg__label">{{ row.label }}</span>
          <span class="sr-chg__text">{{ row.text }}</span>
        </div>
      </section>

      <!-- 各生命阶段核对（整合原「入仓检查」：逐阶段自动体检 + 内联制作步骤 + 发布时自动入库） -->
      <section class="sr-sec sr-stages-sec" data-testid="sr-stage-checks-section">
        <div class="sr-sec__head">
          <div class="sr-sec__title-row">
            <h3 class="sr-sec__title">各生命阶段核对</h3>
            <span class="sr-sec__sub">
              {{ stageCheckSummaryText }}
            </span>
          </div>
          <el-button
            size="small"
            text
            type="primary"
            :loading="stageDraftLoading"
            @click="loadStageDraftChecks"
          >
            重新核对
          </el-button>
        </div>

        <div v-if="activeStageRows.length === 0" class="sr-stages-empty">
          还没有已配料的生命阶段，请先在下方选择任意阶段完成配料后再上线。
        </div>

        <div v-else v-loading="stageDraftLoading" class="sr-stage-list">
          <div
            v-for="row in activeStageRows"
            :key="row.stage.stageCode"
            class="sr-stage-card"
            :class="{
              'is-blocked': row.hasDraftIssues,
              'is-ready': row.canAutoStage || row.stage.actionable
            }"
            :data-testid="`sr-stage-card-${row.stage.stageCode}`"
          >
            <div class="sr-stage-card__top">
              <div class="sr-stage-card__left">
                <el-checkbox
                  v-if="row.canAutoStage"
                  :model-value="stageCheckSelectedMap[row.stage.stageCode] !== false"
                  @update:model-value="(val: any) => setStageAutoInclude(row.stage.stageCode, Boolean(val))"
                />
                <span class="sr-stage-card__name">{{ row.stage.label }}</span>
                <el-tag size="small" :type="row.pillType" effect="plain">
                  {{ row.pillLabel }}
                </el-tag>
              </div>
              <div class="sr-stage-card__actions">
                <el-button
                  v-if="row.stage.designDraftId"
                  size="small"
                  text
                  :type="row.missingSteps ? 'danger' : 'primary'"
                  @click="toggleStageSteps(row.stage.stageCode)"
                >
                  {{
                    expandedStepsStageCode === row.stage.stageCode
                      ? '收起步骤'
                      : row.missingSteps
                        ? '补齐制作步骤'
                        : '制作步骤'
                  }}
                </el-button>
                <el-button
                  v-if="row.stage.designDraftId && row.draftReadiness?.summary.reportAvailable"
                  size="small"
                  text
                  type="primary"
                  @click="openStageNutritionReport(row.stage.designDraftId!, row.draftReadiness!)"
                >
                  营养报告
                </el-button>
                <el-button
                  size="small"
                  text
                  @click="openStageDesigner(row.stage)"
                >
                  编辑配方
                </el-button>
              </div>
            </div>

            <!-- 未通过的阶段门槛 -->
            <div v-if="row.draftReadiness && row.draftReadiness.blockers.length > 0" class="sr-stage-issues">
              <div
                v-for="(issue, idx) in row.draftReadiness.blockers"
                :key="`${row.stage.stageCode}-b-${idx}`"
                class="sr-stage-issue sr-stage-issue--error"
              >
                <span class="sr-stage-issue__text">✗ {{ issue.message }}</span>
                <el-button
                  v-if="issue.code === 'PRODUCTION_STEPS_REQUIRED'"
                  size="small"
                  link
                  type="danger"
                  @click="expandedStepsStageCode = row.stage.stageCode"
                >
                  立即填写 / AI 生成 →
                </el-button>
                <el-button
                  v-else
                  size="small"
                  link
                  type="danger"
                  @click="openStageDesigner(row.stage)"
                >
                  去配方修改 →
                </el-button>
              </div>
            </div>

            <!-- 需关注的阶段提示 -->
            <div v-if="row.draftReadiness && row.draftReadiness.warnings.length > 0" class="sr-stage-issues">
              <div
                v-for="(warn, idx) in row.draftReadiness.warnings"
                :key="`${row.stage.stageCode}-w-${idx}`"
                class="sr-stage-issue sr-stage-issue--warn"
              >
                <span class="sr-stage-issue__text">! {{ warn.message }}</span>
              </div>
            </div>

            <!-- 未完全合规且计划发布时：内联填写人工审核备注 -->
            <div
              v-if="row.needsReviewNote && row.canAutoStage && stageCheckSelectedMap[row.stage.stageCode] !== false"
              class="sr-stage-review"
            >
              <div class="sr-stage-review__label">
                未完全合规 · 人工审核说明 <span class="sr-req">*</span>
              </div>
              <el-input
                v-model="stageReviewNotes[row.stage.stageCode]"
                type="textarea"
                :rows="2"
                maxlength="400"
                show-word-limit
                placeholder="请填写人工复核意见（填写后即可随发布自动入库）"
              />
            </div>

            <!-- 内联制作步骤编辑区 -->
            <div
              v-if="row.stage.designDraftId && expandedStepsStageCode === row.stage.stageCode"
              class="sr-stage-steps-box"
            >
              <ProductionStepsEditor
                :draft-id="row.stage.designDraftId"
                :show-config-gear="isAdmin"
                @saved="reloadSingleStageReadiness(row.stage)"
                @open-config="openReleaseAgentConfig('steps')"
              />
            </div>
          </div>
        </div>
      </section>

      <!-- 顾客会看到的样子 -->
      <section class="sr-sec">
        <div class="sr-sec__head">
          <h3 class="sr-sec__title">顾客会看到的样子</h3>
          <span class="sr-link" @click="toggleEditing">{{ editing ? '收起编辑' : '编辑资料' }}</span>
        </div>

        <div class="sr-look">
          <div class="series-release__cover">
            <el-upload
              class="sr-cover-upload"
              :show-file-list="false"
              :before-upload="handleCoverUpload"
              :disabled="uploading || aiCoverGenerating"
              accept="image/jpeg,image/png,image/webp"
            >
              <div class="sr-cover" :class="{ 'is-empty': !form.coverImageUrl }">
                <img
                  v-if="form.coverImageUrl"
                  :src="form.coverImageUrl"
                  alt="封面图"
                  @click.stop="openCoverPreview(form.coverImageUrl)"
                />
                <span v-else class="sr-cover__empty">上传封面图</span>
                <span v-if="badgeText" class="sr-cover__badge">{{ badgeText }}</span>
                <span v-if="uploading || aiCoverGenerating" class="sr-cover__mask">
                  {{ aiCoverGenerating ? 'AI 正在生成 3 张候选…（约 40–70 秒）' : '上传中…' }}
                </span>
              </div>
            </el-upload>
            <el-upload
              v-if="form.coverImageUrl"
              :show-file-list="false"
              :before-upload="handleCoverUpload"
              :disabled="uploading || aiCoverGenerating"
              accept="image/jpeg,image/png,image/webp"
            >
              <span class="sr-link sr-cover__change">更换封面</span>
            </el-upload>
            <div v-if="isAdmin" class="series-release__ai-cover-actions">
              <el-button
                size="small"
                :loading="aiCoverGenerating"
                :disabled="autofillingRelease || aiCoverGenerating || !!aiCoverUnavailableReason"
                @click="handleGenerateAiCover"
              >
                {{ aiCoverButtonLabel }}
              </el-button>
              <el-button
                :icon="Setting"
                circle
                size="small"
                title="配置 AI 封面模型与摄影提示词"
                @click="coverConfigDrawerVisible = true"
              />
            </div>
            <span v-if="aiCoverHint" class="sr-hint">{{ aiCoverHint }}</span>
          </div>
          <div class="sr-look__info">
            <div class="sr-look__name">{{ effectiveName }}</div>
            <div class="sr-look__selling" :class="{ 'is-empty': !readiness.presentation.sellingPoint }">
              {{ readiness.presentation.sellingPoint || '还没有填写一句话卖点' }}
            </div>
            <div v-if="readiness.presentation.coverBadges.length" class="sr-look__badges">
              <el-tag
                v-for="badge in readiness.presentation.coverBadges"
                :key="badge"
                size="small"
                type="primary"
                effect="plain"
              >
                {{ badge }}
              </el-tag>
            </div>
          </div>
        </div>

        <div v-if="aiCoverCandidates.length > 0" class="series-release__ai-preview">
          <div class="series-release__ai-candidates">
            <div
              v-for="(candidate, index) in aiCoverCandidates"
              :key="candidate.url"
              class="series-release__ai-candidate"
              :class="{ 'is-active': aiCoverSelectedUrl === candidate.url }"
              @click="aiCoverSelectedUrl = candidate.url"
            >
              <span
                v-if="index === 0 && typeof candidate.qcScore === 'number'"
                class="series-release__ai-candidate-badge"
              >AI 优选</span>
              <img
                :src="candidate.url"
                alt="AI 生成封面候选"
                class="series-release__ai-candidate-image"
                @click.stop="openCoverPreview(candidate.url)"
              />
              <span class="series-release__ai-candidate-label">
                {{ candidate.presetLabel }}
                <template v-if="candidate.skeletonLabel"> · {{ candidate.skeletonLabel }}</template>
                <template v-if="typeof candidate.qcScore === 'number'"> · {{ candidate.qcScore }}分</template>
              </span>
            </div>
          </div>
          <div class="series-release__ai-preview-actions">
            <el-button
              size="small"
              type="primary"
              :disabled="!aiCoverSelectedUrl"
              @click="applyAiCoverPreview"
            >用这张</el-button>
            <el-button size="small" @click="discardAiCoverPreview">都不要</el-button>
          </div>
          <span class="sr-hint">点「用这张」会存进发布草稿，发布后才替换顾客看到的封面；没选中的会自动丢弃。</span>
        </div>
        <div v-if="aiCoverError" class="series-release__ai-error">
          <span>{{ aiCoverError }}</span>
          <el-button link type="primary" @click="handleGenerateAiCover">重试</el-button>
        </div>

        <div v-if="editing" class="sr-edit">
          <div class="sr-edit__head">
            改完自动存成草稿，发布后才对顾客生效
            <span class="sr-edit__state">{{ draftSavedText }}</span>
          </div>

          <el-alert
            v-if="draftSaveError"
            class="sr-edit__error"
            type="error"
            :closable="false"
            show-icon
            :title="draftSaveError"
          />

          <div class="sr-field">
            <label class="sr-field__label">健康标签</label>
            <div class="sr-field__body">
              <el-select
                v-model="tagDraft"
                multiple
                filterable
                clearable
                collapse-tags
                collapse-tags-tooltip
                :loading="healthTagsLoading"
                placeholder="至少选择一个健康标签"
                class="sr-select"
                @change="saveHealthTags"
              >
                <el-option
                  v-for="tag in leafHealthTags"
                  :key="tag.id"
                  :label="tag.name"
                  :value="tag.id"
                />
              </el-select>
              <div class="sr-hint">
                至少一个才能发布；低脂 / 易消化 / 单一动物蛋白会进「需求」筛选，其它标签只做展示。
              </div>
            </div>
          </div>

          <div class="sr-field">
            <label class="sr-field__label">食谱名称</label>
            <div class="sr-field__body">
              <AiNameField
                ref="aiNameFieldRef"
                v-model="nameDraft"
                :series-id="seriesId"
                :persist-name="persistNameDraft"
                :show-config-gear="isAdmin"
                @saved="onNameAdopted"
                @open-config="openReleaseAgentConfig('name')"
              />
              <div class="sr-hint">价值点在前、食材在后，最多 12 个字——多了标签印不下。</div>
            </div>
          </div>

          <div class="sr-field">
            <label class="sr-field__label">需求分类</label>
            <div class="sr-field__body">
              <QuickTaxonomyPicker
                :series-id="seriesId"
                :show-title="false"
                :persist-links="persistTaxonomyDraft"
                @saved="refreshReadiness"
              />
              <div class="sr-hint">归类先存进发布草稿，点「发布这一版」后才进货架分组。</div>
            </div>
          </div>

          <div class="sr-field">
            <label class="sr-field__label">一句话卖点</label>
            <div class="sr-field__body">
              <div v-if="isAdmin" class="sr-copy-actions">
                <el-button
                  size="small"
                  :loading="generatingCopywriting"
                  :disabled="generatingCopywriting || autofillingRelease"
                  @click="handleClickGenerateCopywriting"
                >
                  {{ sellingDraft.trim() ? '✦ AI 重写卖点' : '✦ AI 生成卖点与标签' }}
                </el-button>
                <el-button
                  :icon="Setting"
                  circle
                  size="small"
                  title="配置产品线文案模型、提示词与合规词表"
                  @click="openReleaseAgentConfig('copywriting')"
                />
              </div>
              <el-input
                v-model="sellingDraft"
                type="textarea"
                :rows="2"
                :maxlength="RECIPE_PRESENTATION_LIMITS.sellingPoint"
                show-word-limit
                placeholder="例如：含鲜鸭肉与红薯，适合成犬日常维持，符合 FEDIAF 2025"
                @change="saveSellingPoint"
              />
            </div>
          </div>

          <div class="sr-field">
            <label class="sr-field__label">封面角标</label>
            <div class="sr-field__body">
              <el-select
                v-model="badgeDraft"
                multiple
                :multiple-limit="2"
                filterable
                clearable
                collapse-tags
                collapse-tags-tooltip
                :loading="healthTagsLoading"
                placeholder="从合规词表选择（最多 2 个）"
                class="sr-select"
                @change="saveBadges"
              >
                <el-option
                  v-for="tag in eligibleHealthTags"
                  :key="tag.id"
                  :label="tag.name"
                  :value="tag.id"
                />
              </el-select>
              <div class="sr-hint">不选就不显示；封面左下角会空着。</div>
            </div>
          </div>
        </div>
      </section>

      <!-- 还没设计的阶段：一行，点名字直接去设计 -->
      <div v-if="blankStages.length" class="sr-blank">
        <span class="sr-blank__label">还没设计</span>
        <template v-for="(stage, index) in blankStages" :key="stage.stageCode">
          <span v-if="index > 0" class="sr-blank__sep">·</span>
          <span class="sr-link" @click="openStageDesigner(stage)">{{ stage.label }}</span>
        </template>
      </div>
    </div>

    <template #footer>
      <div v-if="readiness" class="sr-foot">
        <span class="sr-foot__tip">{{ footerTip }}</span>
        <div class="sr-foot__actions">
          <el-button v-if="canUnpublish && isAdmin" type="danger" text :loading="unpublishing" @click="handleUnpublish">
            下架整个系列
          </el-button>
          <el-button v-if="showPublish && isAdmin" type="success" :loading="publishing" :disabled="!canTriggerRelease" @click="handleRelease">
            {{ hasLive ? '发布这一版' : '上线这条产品线' }}
          </el-button>
          <el-button v-else @click="visible = false">关闭</el-button>
        </div>
      </div>
    </template>

    <!-- 点封面缩略图看大图（含 AI 候选） -->
    <el-dialog v-model="coverPreviewVisible" title="封面图预览" width="720px" append-to-body>
      <img
        v-if="coverPreviewUrl"
        :src="coverPreviewUrl"
        alt="封面图大图"
        class="series-release__cover-preview-large"
      />
    </el-dialog>

    <!-- 按最新配方勾选重新生成系列展示资料弹窗 -->
    <el-dialog
      v-model="regenerateDialogVisible"
      title="按最新配方重新生成展示资料"
      width="460px"
      append-to-body
      :close-on-click-modal="!autofillingRelease"
    >
      <div class="sr-regen-body">
        <p class="sr-regen-tip">
          将按当前系列最新配方重新生成并覆盖勾选的展示资料（写入发布草稿，不会直接改动线上）；未勾选项保持不变。
        </p>
        <el-checkbox-group v-model="regenerateFields" class="sr-regen-list">
          <el-checkbox value="name" class="sr-regen-item">
            <span class="sr-regen-item__title">食谱名称</span>
            <span class="sr-regen-item__desc">按「价值点｜食材」规范拟定 12 字以内货架名</span>
          </el-checkbox>
          <el-checkbox value="sellingPoint" class="sr-regen-item">
            <span class="sr-regen-item__title">一句话卖点</span>
            <span class="sr-regen-item__desc">按最新主料与营养标准撰写合规卖点</span>
          </el-checkbox>
          <el-checkbox value="healthTags" class="sr-regen-item">
            <span class="sr-regen-item__title">健康标签</span>
            <span class="sr-regen-item__desc">从合规叶子标签库推荐匹配标签</span>
          </el-checkbox>
          <el-checkbox value="coverBadges" class="sr-regen-item">
            <span class="sr-regen-item__title">封面角标</span>
            <span class="sr-regen-item__desc">从合规角标白名单推荐最多 2 个角标</span>
          </el-checkbox>
          <el-checkbox value="coverImage" class="sr-regen-item">
            <span class="sr-regen-item__title">AI 封面图</span>
            <span class="sr-regen-item__desc">按最新原料生成 1 张封面并自动写入草稿</span>
          </el-checkbox>
        </el-checkbox-group>
      </div>
      <template #footer>
        <el-button :disabled="autofillingRelease" @click="regenerateDialogVisible = false">取消</el-button>
        <el-button
          type="primary"
          :loading="autofillingRelease"
          :disabled="regenerateFields.length === 0 || autofillingRelease"
          @click="confirmRegenerateRelease"
        >确认重新生成</el-button>
      </template>
    </el-dialog>

    <!-- AI 重写卖点弹窗（支持选填临时意见） -->
    <el-dialog
      v-model="copyRewriteDialogVisible"
      title="AI 重写一句话卖点"
      width="460px"
      append-to-body
      :close-on-click-modal="!generatingCopywriting"
    >
      <div class="sr-regen-body">
        <p class="sr-regen-tip">
          将按当前配方与合规词表重新撰写一句话卖点；如需定向微调，可填一句临时意见。
        </p>
        <el-input
          v-model="copyRewriteInstruction"
          type="textarea"
          :rows="3"
          maxlength="500"
          show-word-limit
          placeholder="临时修改意见（选填）：例如突出单一动物蛋白、强调鲜肉现制与成犬维持（留空直接重写）"
        />
      </div>
      <template #footer>
        <el-button :disabled="generatingCopywriting" @click="copyRewriteDialogVisible = false">取消</el-button>
        <el-button
          type="primary"
          :loading="generatingCopywriting"
          @click="confirmRewriteCopywriting"
        >确认重写</el-button>
      </template>
    </el-dialog>

    <!-- 管理员专属：产品线命名 / 文案 Agent 配置抽屉 -->
    <WrapupAgentConfigDrawer
      v-if="isAdmin"
      v-model="releaseAgentConfigVisible"
      :prompt-purpose="releaseAgentConfigState.promptPurpose"
      :provider-purpose="releaseAgentConfigState.providerPurpose"
      :title="releaseAgentConfigState.title"
      @saved-and-regenerate="handleReleaseAgentConfigSavedAndRegenerate"
    />

    <!-- 管理员专属：AI 食谱封面配置抽屉 -->
    <RecipeCoverConfigDrawer
      v-if="isAdmin"
      v-model="coverConfigDrawerVisible"
      :show-regenerate="true"
      @saved-and-regenerate="handleCoverConfigSavedAndRegenerate"
    />

    <!-- 阶段营养报告预览抽屉 -->
    <NutritionReportDrawer
      v-model="reportDrawerVisible"
      :snapshot="reportSnapshot"
      :loading="reportLoading"
      :error="reportError"
      @retry="retryStageNutritionReport"
    />
  </el-drawer>
</template>

<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import type { UploadProps } from 'element-plus'
import { Setting, WarningFilled } from '@element-plus/icons-vue'
import { nutritionGovernanceApi } from '@/api/nutritionGovernance'
import { recipeDesignerApi } from '@/api/recipeDesigner'
import { recipeApi } from '@/api/recipes'
import { recipeHealthTagApi, type RecipeHealthTag } from '@/api/recipeHealthTags'
import {
  RECIPE_PRESENTATION_LIMITS,
  validatePresentationCoverFile
} from '@/utils/recipeDesigner/presentation'
import {
  SERIES_AI_COVER_TIMEOUT_MESSAGE,
  resolveSeriesAiCoverButtonLabel,
  resolveSeriesAiCoverHint,
  resolveSeriesAiCoverUnavailableReason,
  type SeriesAiCoverContext
} from '@/utils/recipeDesigner/seriesAiCover'
import { isTemporarySeriesName } from '@/utils/recipeDesigner/seriesName'
import { getApiErrorMessage } from '@/utils/apiError'
import { useIsAdmin } from '@/composables/useAdminRole'
import AiNameField from './AiNameField.vue'
import NutritionReportDrawer from './NutritionReportDrawer.vue'
import ProductionStepsEditor from './ProductionStepsEditor.vue'
import QuickTaxonomyPicker from './QuickTaxonomyPicker.vue'
import WrapupAgentConfigDrawer from './WrapupAgentConfigDrawer.vue'
import RecipeCoverConfigDrawer from '@/views/AgentConfig/RecipeCoverConfigDrawer.vue'
import { resolveNutritionReportAction } from '@/utils/recipeDesigner/nutritionReport'
import type {
  AiCoverCandidate,
  CatalogReleaseWrapupField,
  DraftLaunchReadiness,
  DraftNutritionReportEnvelope,
  SeriesReleaseDraftField,
  SeriesReleaseReadiness,
  SeriesReleaseResult,
  SeriesReleaseStageReadiness
} from '@/types/recipeDesigner'

const props = defineProps<{
  modelValue: boolean
  seriesId: string
  seriesName?: string
}>()

const emit = defineEmits<{
  (e: 'update:modelValue', value: boolean): void
  (e: 'released', result: SeriesReleaseResult): void
  (e: 'updated', result: unknown): void
  (e: 'saved'): void
  /** 去设计某个还没做的阶段：交给列表页复用它的进编辑器逻辑 */
  (e: 'design-stage', stageCode: string): void
}>()

const visible = computed({
  get: () => props.modelValue,
  set: (value: boolean) => emit('update:modelValue', value)
})

const isAdmin = useIsAdmin()
const readiness = ref<SeriesReleaseReadiness | null>(null)
const loading = ref(false)
const error = ref('')

const editing = ref(false)
const uploading = ref(false)
const publishing = ref(false)
const unpublishing = ref(false)

// 阶段核对（整合原「入仓检查」：加载各未入库草稿体检结果、制作步骤、营养报告与审核说明）
const stageDraftLoading = ref(false)
const stageDraftReadinessMap = reactive<Record<string, DraftLaunchReadiness>>({})
const stageCheckSelectedMap = reactive<Record<string, boolean>>({})
const stageReviewNotes = reactive<Record<string, string>>({})
const expandedStepsStageCode = ref<string | null>(null)
let stageCheckSeq = 0

// 营养报告预览
const reportDrawerVisible = ref(false)
const reportSnapshot = ref<DraftNutritionReportEnvelope | null>(null)
const reportLoading = ref(false)
const reportError = ref('')
let activeReportDraftId = ''
let activeReportReadiness: DraftLaunchReadiness | null = null
let reportRequestSeq = 0

/**
 * 草稿保存队列（2026-11-08 审核修复）。
 *
 * 之前 `draftSaving` 为真时直接 return，连点保存会静默丢掉后一次输入；
 * 现在改成一串 patch 排队 / 合并，最后一个字段值一定写得进去。
 */
interface QueuedDraftSave {
  seriesId: string
  patch: Record<string, unknown>
  resolve: () => void
  reject: (reason?: unknown) => void
}
const saveQueue: QueuedDraftSave[] = []
let saveLoop: Promise<void> | null = null
const draftSaving = ref(false)
const draftSaveError = ref('')
const draftSavedAt = ref<Date | null>(null)
/**
 * 乐观锁基线：打开抽屉 / 上次保存拿到的 `releaseDraft.updatedAt`。
 * 与数据库对不上时后端 409，避免两个人同时改互相覆盖。
 */
const expectedUpdatedAt = ref<string | null>(null)

const nameDraft = ref('')
const sellingDraft = ref('')
const badgeDraft = ref<string[]>([])
const tagDraft = ref<string[]>([])
const aiNameFieldRef = ref<InstanceType<typeof AiNameField> | null>(null)

// 一键 AI 补齐与按项重生成状态
const autofillingRelease = ref(false)
const generatingCopywriting = ref(false)
const regenerateDialogVisible = ref(false)
const ALL_RELEASE_FIELDS: CatalogReleaseWrapupField[] = [
  'name',
  'sellingPoint',
  'healthTags',
  'coverBadges',
  'coverImage'
]
const regenerateFields = ref<CatalogReleaseWrapupField[]>([...ALL_RELEASE_FIELDS])
const copyRewriteDialogVisible = ref(false)
const copyRewriteInstruction = ref('')

// 管理员小齿轮配置抽屉状态
const releaseAgentConfigVisible = ref(false)
const coverConfigDrawerVisible = ref(false)
const releaseAgentConfigState = reactive<{
  target: 'name' | 'copywriting' | 'steps'
  promptPurpose: string
  providerPurpose: string
  title: string
}>({
  target: 'name',
  promptPurpose: 'RECIPE_NAMING_CATALOG',
  providerPurpose: 'RECIPE_NAMING',
  title: '产品线食谱命名配置'
})

const hasMissingReleasePresentation = computed(() => {
  if (!readiness.value) return false
  return (
    isTemporarySeriesName(effectiveName.value) ||
    !String(readiness.value.presentation.sellingPoint ?? '').trim() ||
    !(readiness.value.presentation.targetHealthTags ?? []).length ||
    !String(readiness.value.presentation.coverImageUrl ?? '').trim()
  )
})

const healthTags = ref<RecipeHealthTag[]>([])
const healthTagsLoading = ref(false)
/** 只让叶子标签可选：分组标签（原料事实/营养特性…）不作为发布标签 */
const leafHealthTags = computed(() => {
  const parentIds = new Set(
    healthTags.value
      .map((tag) => tag.parentId)
      .filter((id): id is string => Boolean(id))
  )
  return healthTags.value.filter((tag) => !parentIds.has(tag.id))
})

/** AI 系列封面（2026-11-08 恢复，采用后写发布草稿） */
const aiCoverAvailable = ref<boolean | null>(null)
const aiCoverGenerating = ref(false)
const aiCoverCandidates = ref<AiCoverCandidate[]>([])
const aiCoverSelectedUrl = ref('')
const aiCoverError = ref('')
let aiCoverRequestSeq = 0
/** 本次会话里上传 / 采用、但还没被发布固化的封面，换掉时要回收 */
const pendingCoverUrl = ref('')
const pendingCoverReason = ref<'PREVIEW_DISCARDED' | 'UPLOAD_DISCARDED'>(
  'PREVIEW_DISCARDED'
)

/** 点封面缩略图看大图：主封面 / AI 候选共用同一个弹窗 */
const coverPreviewUrl = ref('')
const coverPreviewVisible = computed({
  get: () => Boolean(coverPreviewUrl.value),
  set: (visible: boolean) => {
    if (!visible) coverPreviewUrl.value = ''
  }
})

/** 展示资料的只读快照：模板里统一从这取，避免各处散着读 readiness */
const form = computed(() => ({
  coverImageUrl: readiness.value?.presentation.coverImageUrl ?? ''
}))

const DRAFT_FIELD_LABELS: Record<SeriesReleaseDraftField, string> = {
  name: '食谱名称',
  coverImageUrl: '封面图',
  coverTitle: '封面标题',
  sellingPoint: '一句话卖点',
  targetHealthTags: '健康标签',
  coverBadges: '封面角标',
  taxonomy: '需求分类'
}

const hasLive = computed(() => readiness.value?.businessStatus === 'PUBLIC')
const hasDraft = computed(() => readiness.value?.releaseDraft?.exists === true)
/** 有待上线 / 待更新的配方版本（只有新版本、没改资料时也要能发） */
const actionableCount = computed(
  () => readiness.value?.stages.filter((stage) => stage.actionable).length ?? 0
)

interface ActiveStageCheckRow {
  stage: SeriesReleaseStageReadiness
  draftReadiness: DraftLaunchReadiness | null
  hasUnstagedDraftItems: boolean
  canAutoStage: boolean
  hasDraftIssues: boolean
  missingSteps: boolean
  needsReviewNote: boolean
  pillLabel: string
  pillType: 'success' | 'warning' | 'primary' | 'danger' | 'info'
}

const activeStageRows = computed<ActiveStageCheckRow[]>(() => {
  const stages = readiness.value?.stages ?? []
  const rows: ActiveStageCheckRow[] = []
  for (const stage of stages) {
    const dr = stage.designDraftId ? stageDraftReadinessMap[stage.stageCode] ?? null : null
    const hasUnstagedDraftItems = Boolean(
      stage.designDraftId &&
        (dr ? dr.summary.itemCount > 0 : stage.status === 'DRAFT')
    )
    const isActive =
      stage.status === 'PUBLIC' ||
      stage.status === 'READY' ||
      hasUnstagedDraftItems
    if (!isActive) continue

    const hasDraftIssues = Boolean(hasUnstagedDraftItems && dr && !dr.ready)
    const canAutoStage = Boolean(hasUnstagedDraftItems && dr && dr.ready)
    const missingSteps = Boolean(
      dr?.blockers.some((b) => b.code === 'PRODUCTION_STEPS_REQUIRED')
    )
    const needsReviewNote = Boolean(
      dr?.warnings.some((w) => w.code === 'REVIEW_REQUIRED')
    )

    let pillLabel = '已上线'
    let pillType: ActiveStageCheckRow['pillType'] = 'success'
    if (hasDraftIssues) {
      pillLabel = `待处理 ${dr?.blockers.length ?? 1} 项`
      pillType = 'danger'
    } else if (canAutoStage) {
      pillLabel = stage.status === 'PUBLIC' ? '有改动 · 发布时自动更新' : '核对通过 · 自动入库'
      pillType = 'success'
    } else if (hasUnstagedDraftItems && !dr) {
      pillLabel = '核对中…'
      pillType = 'info'
    } else if (stage.status === 'READY') {
      pillLabel = `已入仓待发 v${stage.latestRecipeVersion ?? 1}`
      pillType = 'primary'
    } else if (stage.status === 'PUBLIC' && stage.hasPendingUpdate) {
      pillLabel = `有新版本待发 v${stage.publishedRecipeVersion ?? '-'} → v${stage.latestRecipeVersion ?? '-'}`
      pillType = 'warning'
    } else if (stage.status === 'PUBLIC') {
      pillLabel = `已上线 v${stage.publishedRecipeVersion ?? stage.latestRecipeVersion ?? 1}`
      pillType = 'success'
    }

    rows.push({
      stage,
      draftReadiness: dr,
      hasUnstagedDraftItems,
      canAutoStage,
      hasDraftIssues,
      missingSteps,
      needsReviewNote,
      pillLabel,
      pillType
    })
  }
  return rows
})

const autoStageCandidates = computed(() =>
  activeStageRows.value.filter(
    (row) =>
      row.canAutoStage &&
      stageCheckSelectedMap[row.stage.stageCode] !== false
  )
)

const missingReviewNoteStages = computed(() =>
  autoStageCandidates.value.filter(
    (row) =>
      row.needsReviewNote &&
      !String(stageReviewNotes[row.stage.stageCode] ?? '').trim()
  )
)

const stageCheckSummaryText = computed(() => {
  const activeCount = activeStageRows.value.length
  if (activeCount === 0) return '暂无已配料阶段'
  const readyAuto = autoStageCandidates.value.length
  const blocked = activeStageRows.value.filter((r) => r.hasDraftIssues).length
  const parts = [`已配料 ${activeCount}/5`]
  if (readyAuto > 0) parts.push(`${readyAuto} 个发布时自动入库`)
  if (blocked > 0) parts.push(`${blocked} 个有待处理项`)
  return parts.join(' · ')
})

const hasPendingStages = computed(
  () => actionableCount.value > 0 || autoStageCandidates.value.length > 0
)

const canTriggerRelease = computed(() => {
  const value = readiness.value
  if (!value || stageDraftLoading.value) return false
  if (value.blockers.length > 0 || isTemporaryName.value) return false
  if (missingReviewNoteStages.value.length > 0) return false
  return value.canRelease || autoStageCandidates.value.length > 0
})

const effectiveName = computed(
  () => readiness.value?.name || props.seriesName || '未命名系列'
)

const isTemporaryName = computed(() => isTemporarySeriesName(effectiveName.value))

const nameChanged = computed(
  () => readiness.value?.releaseDraft?.changedFields.includes('name') === true
)

const headSubtitle = computed(() => {
  const parts = [effectiveName.value]
  if (nameChanged.value) parts.push('名称已改，发布后生效')
  const at = readiness.value?.releaseDraft?.updatedAt
  if (at) parts.push(`草稿已保存 ${formatTime(at)}`)
  return parts.join(' · ')
})

const statePill = computed<{ label: string; type: 'info' | 'success' | 'warning' }>(() => {
  const value = readiness.value
  if (!value) return { label: '未就绪', type: 'info' }
  if (value.blockers.length > 0) return { label: '还不能发布', type: 'warning' }
  if (!hasLive.value) return { label: '未上线', type: 'info' }
  if (hasDraft.value) return { label: '有草稿待发布', type: 'warning' }
  if (hasPendingStages.value) return { label: '有新版本待发布', type: 'warning' }
  return { label: '已是最新', type: 'success' }
})

/** 这次发布会改变什么：展示资料按字段、配方按阶段。 */
const changeRows = computed(() => {
  const value = readiness.value
  if (!value) return [] as Array<{ label: string; text: string }>
  const rows: Array<{ label: string; text: string }> = []

  const fields = value.releaseDraft?.changedFields ?? []
  const fieldText = fields.map((field) => DRAFT_FIELD_LABELS[field] ?? field).join(' · ')
  if (fieldText) rows.push({ label: '展示资料', text: fieldText })

  const stageParts: string[] = []
  const coveredCodes = new Set<string>()
  for (const row of autoStageCandidates.value) {
    coveredCodes.add(row.stage.stageCode)
    stageParts.push(
      row.stage.status === 'PUBLIC'
        ? `${row.stage.label}（自动入库更新）`
        : `${row.stage.label}（自动入库上线）`
    )
  }
  const stages = value.stages.filter(
    (stage) => stage.actionable && !coveredCodes.has(stage.stageCode)
  )
  for (const stage of stages) {
    if (stage.status === 'READY') {
      stageParts.push(`${stage.label} 新增 v${stage.latestRecipeVersion ?? 1}`)
    } else {
      stageParts.push(
        `${stage.label} v${stage.publishedRecipeVersion ?? '-'} → v${stage.latestRecipeVersion ?? '-'}`
      )
    }
  }
  if (stageParts.length > 0) {
    rows.push({ label: '配方版本', text: stageParts.join(' · ') })
  }
  return rows
})

const blankStages = computed(() => {
  const activeSet = new Set(activeStageRows.value.map((r) => r.stage.stageCode))
  return (readiness.value?.stages ?? []).filter(
    (stage) => !activeSet.has(stage.stageCode)
  )
})

const badgeText = computed(() => (readiness.value?.presentation.coverBadges ?? []).join(' · '))

const blockerText = computed(() =>
  (readiness.value?.blockers ?? []).map((blocker) => blocker.message).join('；')
)

const footerTip = computed(() => {
  const value = readiness.value
  if (!value) return ''
  if (value.blockers.length > 0 || isTemporaryName.value) return '补齐上方系列资料后才能发布'
  if (missingReviewNoteStages.value.length > 0) {
    return `请先为「${missingReviewNoteStages.value.map((r) => r.stage.label).join('、')}」填写人工审核说明`
  }
  if (!hasLive.value && actionableCount.value === 0 && autoStageCandidates.value.length === 0) {
    return '请先处理上方阶段待补项，至少有 1 个核对通过的阶段才能上线'
  }
  if (!hasLive.value) return '上线后将自动入库已勾选阶段并展示给顾客'
  if (hasDraft.value || hasPendingStages.value) return '发布后顾客立即可见'
  return '没有待发布的内容，顾客看到的就是最新版'
})

/** 「已是最新」时唯一的主操作是关闭；有草稿 / 有新版本 / 未上线都要能发 */
const showPublish = computed(
  () => hasDraft.value || hasPendingStages.value || !hasLive.value
)
const canUnpublish = computed(() => hasLive.value)

const draftSavedText = computed(() => {
  if (draftSaving.value) return '保存中…'
  if (draftSaveError.value) return '保存失败，见上方提示'
  const at =
    draftSavedAt.value ??
    (readiness.value?.releaseDraft?.updatedAt
      ? new Date(readiness.value.releaseDraft.updatedAt)
      : null)
  return at ? `已自动保存 ${formatTime(at)}` : '改动会先存成草稿'
})

const eligibleHealthTags = computed(() =>
  healthTags.value.filter((tag) => tag.coverBadgeEligible === true)
)

/** AI 封面按钮状态：生成中不阻断其它字段保存，只避免两个写封面的动作打架 */
const aiCoverContext = computed<SeriesAiCoverContext>(() => ({
  isAdmin: isAdmin.value,
  available: aiCoverAvailable.value,
  generating: aiCoverGenerating.value,
  busy: uploading.value || publishing.value || unpublishing.value,
  savedSeriesName: nameDraft.value || readiness.value?.name || '',
  hasCover: Boolean(form.value.coverImageUrl),
  isLive: hasLive.value
}))
const aiCoverUnavailableReason = computed(() =>
  resolveSeriesAiCoverUnavailableReason(aiCoverContext.value)
)
const aiCoverHint = computed(() =>
  resolveSeriesAiCoverHint(aiCoverContext.value)
)
const aiCoverButtonLabel = computed(() =>
  resolveSeriesAiCoverButtonLabel(
    aiCoverContext.value.hasCover,
    aiCoverGenerating.value
  )
)

function formatTime(value: string | Date): string {
  const date = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(date.getTime())) return '—'
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`
}

async function loadReadiness(): Promise<void> {
  if (!props.seriesId) {
    error.value = '缺少系列 id，无法检查发布条件'
    return
  }
  loading.value = true
  error.value = ''
  try {
    const result = await recipeDesignerApi.getSeriesReleaseReadiness(props.seriesId)
    applyReadiness(result)
    nameDraft.value = result.name || props.seriesName || ''
    sellingDraft.value = result.presentation.sellingPoint ?? ''
    badgeDraft.value = result.presentation.coverBadgeIds?.length
      ? [...result.presentation.coverBadgeIds]
      : await resolveBadgeIds(result.presentation.coverBadges)
    tagDraft.value = Array.isArray(result.presentation.targetHealthTags)
      ? [...result.presentation.targetHealthTags]
      : []
    await loadStageDraftChecks()
  } catch {
    error.value = '系列发布检查加载失败，请稍后重试'
  } finally {
    loading.value = false
  }
}

function setStageAutoInclude(stageCode: string, checked: boolean): void {
  stageCheckSelectedMap[stageCode] = checked
}

function toggleStageSteps(stageCode: string): void {
  expandedStepsStageCode.value =
    expandedStepsStageCode.value === stageCode ? null : stageCode
}

async function loadStageDraftChecks(): Promise<void> {
  const stages = (readiness.value?.stages ?? []).filter((s) => Boolean(s.designDraftId))
  if (stages.length === 0) {
    for (const k of Object.keys(stageDraftReadinessMap)) delete stageDraftReadinessMap[k]
    return
  }
  const seq = ++stageCheckSeq
  stageDraftLoading.value = true
  try {
    const results = await Promise.allSettled(
      stages.map(async (stage) => ({
        stageCode: stage.stageCode,
        readiness: await recipeDesignerApi.getDraftLaunchReadiness(stage.designDraftId!)
      }))
    )
    if (seq !== stageCheckSeq) return
    for (const k of Object.keys(stageDraftReadinessMap)) delete stageDraftReadinessMap[k]
    for (const res of results) {
      if (res.status === 'fulfilled') {
        stageDraftReadinessMap[res.value.stageCode] = res.value.readiness
        if (stageCheckSelectedMap[res.value.stageCode] === undefined) {
          stageCheckSelectedMap[res.value.stageCode] = true
        }
      }
    }
  } finally {
    if (seq === stageCheckSeq) {
      stageDraftLoading.value = false
    }
  }
}

async function reloadSingleStageReadiness(stage: SeriesReleaseStageReadiness): Promise<void> {
  if (!stage.designDraftId) return
  try {
    const dr = await recipeDesignerApi.getDraftLaunchReadiness(stage.designDraftId)
    stageDraftReadinessMap[stage.stageCode] = dr
  } catch {
    // 忽略局部刷新失败
  }
}

async function openStageNutritionReport(
  draftId: string,
  dr: DraftLaunchReadiness
): Promise<void> {
  activeReportDraftId = draftId
  activeReportReadiness = dr
  const action = resolveNutritionReportAction(dr.summary)
  const needsGenerate = action.kind !== 'view'
  const seq = ++reportRequestSeq

  reportSnapshot.value = null
  reportError.value = ''
  reportLoading.value = true
  reportDrawerVisible.value = true

  try {
    const snapshot = needsGenerate
      ? await recipeDesignerApi.generateDraftNutritionReport(draftId)
      : await recipeDesignerApi.getDraftNutritionReport(draftId)
    if (seq !== reportRequestSeq) return
    reportSnapshot.value = snapshot
  } catch (err) {
    if (seq !== reportRequestSeq) return
    reportError.value = getApiErrorMessage(err, '营养报告加载失败，请重试')
  } finally {
    if (seq === reportRequestSeq) {
      reportLoading.value = false
    }
  }
}

async function retryStageNutritionReport(): Promise<void> {
  if (!activeReportDraftId || !activeReportReadiness) return
  await openStageNutritionReport(activeReportDraftId, activeReportReadiness)
}

/**
 * 只刷新门槛与乐观锁基线，不动正在编辑的输入框。
 * 保存后必须重拉：首次补齐封面卖点、只改资料草稿等都会改变 canRelease。
 */
async function refreshReadiness(): Promise<void> {
  if (!props.seriesId) return
  const fresh = await recipeDesignerApi.getSeriesReleaseReadiness(props.seriesId)
  applyReadiness(fresh)
}

function applyReadiness(result: SeriesReleaseReadiness): void {
  readiness.value = result
  expectedUpdatedAt.value = result.releaseDraft.updatedAt
}

/** 角标回传的是名称（旧后端没有 id）：按名称反查一次。 */
async function resolveBadgeIds(names: string[]): Promise<string[]> {
  await loadHealthTags()
  return eligibleHealthTags.value
    .filter((tag) => names.includes(tag.name))
    .map((tag) => tag.id)
}

async function loadHealthTags(): Promise<void> {
  if (healthTags.value.length > 0) return
  healthTagsLoading.value = true
  try {
    const tags = await recipeHealthTagApi.list()
    healthTags.value = Array.isArray(tags) ? tags : []
  } catch {
    healthTags.value = []
  } finally {
    healthTagsLoading.value = false
  }
}

/**
 * 草稿保存串行队列：同一时间的多个 patch 合并成一次请求（后写覆盖先写），
 * 保存中再点保存也不会丢字段。
 */
function enqueueDraftPatch(patch: Record<string, unknown>): Promise<void> {
  if (!props.seriesId) return Promise.reject(new Error('缺少系列 id'))
  return new Promise((resolve, reject) => {
    saveQueue.push({ seriesId: props.seriesId, patch, resolve, reject })
    void startSaveLoop()
  })
}

function startSaveLoop(): Promise<void> {
  if (saveLoop) return saveLoop
  saveLoop = (async () => {
    draftSaving.value = true
    while (saveQueue.length > 0) {
      const batch = saveQueue.splice(0, saveQueue.length)
      const targetSeriesId = batch[0]?.seriesId ?? props.seriesId
      const current = batch.filter((item) => item.seriesId === targetSeriesId)
      const rest = batch.filter((item) => item.seriesId !== targetSeriesId)
      if (rest.length > 0) saveQueue.unshift(...rest)

      const mergedPatch: Record<string, unknown> = {}
      for (const item of current) Object.assign(mergedPatch, item.patch)

      try {
        const result = await recipeDesignerApi.saveSeriesReleaseDraft(
          targetSeriesId,
          {
            ...mergedPatch,
            expectedUpdatedAt: expectedUpdatedAt.value
          } as never
        )
        if (targetSeriesId === props.seriesId) {
          expectedUpdatedAt.value = result.updatedAt ?? null
          draftSavedAt.value = result.updatedAt ? new Date(result.updatedAt) : null
          draftSaveError.value = ''
          // 保存会改变 canRelease / blockers，必须重拉门槛，否则按钮停在旧状态
          const fresh = await recipeDesignerApi.getSeriesReleaseReadiness(targetSeriesId)
          if (targetSeriesId === props.seriesId) {
            applyReadiness(fresh)
            emit('saved')
          }
        }
        for (const item of current) item.resolve()
      } catch (saveError) {
        const conflict =
          (saveError as { response?: { status?: number } })?.response?.status === 409
        const message = conflict
          ? '发布草稿刚被其他人改过，已刷新成最新版本，请检查后重新保存'
          : getApiErrorMessage(saveError, '草稿保存失败，请重试')
        draftSaveError.value = message
        ElMessage.error(message)
        if (conflict && targetSeriesId === props.seriesId) {
          try {
            await refreshReadiness()
          } catch {
            // 刷新失败不掩盖原来的 409 提示
          }
        }
        for (const item of current) item.reject(saveError)
      }
    }
  })().finally(() => {
    saveLoop = null
    draftSaving.value = false
  })
  return saveLoop
}

/** 发布前必须等保存队列落地：否则最后一笔改动不在草稿里，发布会漏掉。 */
async function flushDraftSaves(): Promise<void> {
  while (saveLoop || saveQueue.length > 0) {
    await startSaveLoop()
  }
  if (draftSaveError.value) {
    throw new Error(draftSaveError.value)
  }
}

function toggleEditing(): void {
  editing.value = !editing.value
  if (editing.value) {
    void loadHealthTags()
    void loadAiCoverAvailability()
  }
}

/** AI 起名：采用 / 失焦都写发布草稿，随发布生效 */
async function persistNameDraft(name: string): Promise<void> {
  await enqueueDraftPatch({ name })
}

/** 快速归类也走同一个保存队列，避免和名字/卖点并发时把乐观锁基线冲掉 */
async function persistTaxonomyDraft(
  links: Array<{ kindId: string; nodeId: string }>
): Promise<void> {
  await enqueueDraftPatch({ taxonomy: links })
}

function onNameAdopted(name: string): void {
  nameDraft.value = name
  emit('saved')
  void refreshReadiness().catch(() => undefined)
}

function saveSellingPoint(): void {
  void enqueueDraftPatch({ sellingPoint: sellingDraft.value }).catch(
    () => undefined
  )
}

function saveBadges(): void {
  void enqueueDraftPatch({ badgeHealthTagIds: [...badgeDraft.value] }).catch(
    () => undefined
  )
}

function saveHealthTags(): void {
  void enqueueDraftPatch({ targetHealthTags: [...tagDraft.value] }).catch(
    () => undefined
  )
}

/**
 * 上传封面：先拿 URL，再等草稿保存真正成功才提示「已存进草稿」。
 * 保存失败时把刚上传的图回收，避免 COS 里留孤儿。
 */
const handleCoverUpload: UploadProps['beforeUpload'] = async (file) => {
  const validation = validatePresentationCoverFile(file)
  if (validation) {
    ElMessage.error(validation)
    return false
  }
  uploading.value = true
  try {
    const result = await recipeApi.uploadImage(file)
    try {
      await enqueueDraftPatch({ coverImageUrl: result.url })
    } catch {
      /**
       * 保存失败时**不**回收刚上传的图：请求可能已经在服务端成功、只是
       * 响应没回来，贸然回收会让草稿指向一张已删除的图。宁可留一张孤儿图，
       * 也不能把草稿弄坏；用户重试保存即可。
       */
      return false
    }
    const previous = pendingCoverUrl.value
    if (
      previous &&
      previous !== result.url &&
      previous !== readiness.value?.presentation.coverImageUrl
    ) {
      void recipeDesignerApi
        .discardAiCoverPreview(previous, pendingCoverReason.value)
        .catch(() => undefined)
    }
    pendingCoverUrl.value = result.url
    pendingCoverReason.value = 'UPLOAD_DISCARDED'
    ElMessage.success('封面已存进草稿，发布后生效')
  } catch (uploadError) {
    if (!(uploadError as { __apiErrorToasted?: boolean })?.__apiErrorToasted) {
      ElMessage.error(getApiErrorMessage(uploadError, '封面图上传失败'))
    }
  } finally {
    uploading.value = false
  }
  return false
}

/**
 * AI 生图能不能用（2026-10-27）。
 * 查失败按「不可用」处理，不弹错 —— 入口不该因为一次查询失败就报红。
 */
async function loadAiCoverAvailability(): Promise<void> {
  if (!isAdmin.value) {
    aiCoverAvailable.value = null
    return
  }
  try {
    const config = await nutritionGovernanceApi.getRecipeCoverConfig()
    aiCoverAvailable.value = Boolean(config?.ready)
  } catch {
    aiCoverAvailable.value = false
  }
}

/**
 * AI 生成系列封面（一次 3 张）：只出候选，点「用这张」才写进发布草稿。
 * 失败 / 超时保留原封面，只记错误 + 提供重试，不自动重试。
 */
async function handleGenerateAiCover(): Promise<void> {
  if (!props.seriesId || aiCoverGenerating.value) return
  if (aiCoverUnavailableReason.value) return

  if (form.value.coverImageUrl) {
    try {
      await ElMessageBox.confirm(
        '重新生成需要再调用一次 AI（一次 3 张，约 0.6 元）。生成后挑一张，点「用这张」才会替换当前封面。继续？',
        '重新生成封面',
        {
          type: 'warning',
          confirmButtonText: '继续生成',
          cancelButtonText: '取消'
        }
      )
    } catch {
      return
    }
  }

  if (aiCoverCandidates.value.length > 0) {
    discardAiCoverPreview()
  }
  const seq = ++aiCoverRequestSeq
  aiCoverGenerating.value = true
  aiCoverError.value = ''
  try {
    const result = await recipeDesignerApi.generateSeriesAiCover(
      props.seriesId,
      3
    )
    if (seq !== aiCoverRequestSeq) return
    aiCoverCandidates.value =
      result.candidates && result.candidates.length > 0
        ? result.candidates
        : [
            {
              url: result.url,
              preset: '',
              presetLabel: '默认',
              skeleton: '',
              skeletonLabel: ''
            }
          ]
    aiCoverSelectedUrl.value = aiCoverCandidates.value[0]?.url ?? ''
    ElMessage.success('已生成 3 张候选，挑一张再采用')
  } catch (error: any) {
    if (seq !== aiCoverRequestSeq) return
    // 全局拦截器已经弹过一次；这里只保留可回看的红字
    aiCoverError.value =
      error?.code === 'ECONNABORTED'
        ? SERIES_AI_COVER_TIMEOUT_MESSAGE
        : `AI 生成失败：${getApiErrorMessage(error, '请点重试')}`
  } finally {
    if (seq === aiCoverRequestSeq) {
      aiCoverGenerating.value = false
    }
  }
}

/** 丢弃全部候选：未采用的图进回收站，不留孤儿 */
function discardAiCoverPreview(): void {
  const urls = aiCoverCandidates.value.map((item) => item.url)
  aiCoverCandidates.value = []
  aiCoverSelectedUrl.value = ''
  for (const url of urls) {
    void recipeDesignerApi
      .discardAiCoverPreview(url, 'PREVIEW_DISCARDED')
      .catch(() => undefined)
  }
}

/** 用选中的候选替换草稿封面；没选中的候选直接回收。 */
async function applyAiCoverPreview(): Promise<void> {
  const chosen = aiCoverSelectedUrl.value
  if (!chosen) return
  try {
    await enqueueDraftPatch({ coverImageUrl: chosen })
  } catch {
    // 保存失败：候选保留，方便直接重试
    return
  }
  for (const candidate of aiCoverCandidates.value) {
    if (candidate.url === chosen) continue
    void recipeDesignerApi
      .discardAiCoverPreview(candidate.url, 'PREVIEW_DISCARDED')
      .catch(() => undefined)
  }
  pendingCoverUrl.value = chosen
  pendingCoverReason.value = 'PREVIEW_DISCARDED'
  aiCoverCandidates.value = []
  aiCoverSelectedUrl.value = ''
  aiCoverError.value = ''
  ElMessage.success('封面已存进发布草稿，发布后生效')
}

function openCoverPreview(url?: string | null): void {
  const target = String(url ?? '').trim()
  if (!target) return
  coverPreviewUrl.value = target
}

function openStageDesigner(stage: { stageCode: string }): void {
  visible.value = false
  emit('design-stage', stage.stageCode)
}

function openReleaseAgentConfig(target: 'name' | 'copywriting' | 'steps'): void {
  releaseAgentConfigState.target = target
  if (target === 'name') {
    releaseAgentConfigState.promptPurpose = 'RECIPE_NAMING_CATALOG'
    releaseAgentConfigState.providerPurpose = 'RECIPE_NAMING'
    releaseAgentConfigState.title = '产品线食谱命名配置'
  } else if (target === 'steps') {
    releaseAgentConfigState.promptPurpose = 'RECIPE_PRODUCTION_STEPS'
    releaseAgentConfigState.providerPurpose = 'RECIPE_PRODUCTION_STEPS'
    releaseAgentConfigState.title = '制作步骤生成配置'
  } else {
    releaseAgentConfigState.promptPurpose = 'RECIPE_COPYWRITING'
    releaseAgentConfigState.providerPurpose = 'RECIPE_COPYWRITING'
    releaseAgentConfigState.title = '产品线食谱文案配置'
  }
  releaseAgentConfigVisible.value = true
}

function handleReleaseAgentConfigSavedAndRegenerate(): void {
  if (releaseAgentConfigState.target === 'name') {
    aiNameFieldRef.value?.triggerGenerate?.()
  } else if (releaseAgentConfigState.target === 'copywriting') {
    void runGenerateCopywriting()
  }
}

async function handleCoverConfigSavedAndRegenerate(): Promise<void> {
  void loadAiCoverAvailability()
  if (!props.seriesId || autofillingRelease.value) return
  autofillingRelease.value = true
  try {
    await flushDraftSaves().catch(() => undefined)
    const res = await recipeDesignerApi.autofillSeriesRelease(props.seriesId, {
      overwrite: true,
      fields: ['coverImage']
    })
    await loadReadiness()
    emit('saved')
    if (res.errors.length > 0) {
      ElMessage.warning(res.errors.map((e) => e.message).join('；'))
    } else {
      ElMessage.success('已按新配置重新生成 1 张封面图并写入发布草稿')
    }
  } catch (err) {
    ElMessage.error(getApiErrorMessage(err, '重新生成封面图失败'))
  } finally {
    autofillingRelease.value = false
  }
}

function handleClickGenerateCopywriting(): void {
  if (sellingDraft.value.trim()) {
    copyRewriteInstruction.value = ''
    copyRewriteDialogVisible.value = true
    return
  }
  void runGenerateCopywriting()
}

async function confirmRewriteCopywriting(): Promise<void> {
  const instruction = copyRewriteInstruction.value.trim()
  copyRewriteDialogVisible.value = false
  await runGenerateCopywriting(instruction || undefined)
}

async function runGenerateCopywriting(editInstruction?: string): Promise<void> {
  if (!props.seriesId || generatingCopywriting.value) return
  generatingCopywriting.value = true
  try {
    await flushDraftSaves().catch(() => undefined)
    const result = await recipeDesignerApi.generateSeriesCopywriting(
      props.seriesId,
      editInstruction ? { editInstruction } : undefined
    )
    const patch: Record<string, unknown> = {}
    if (result.sellingPoint) {
      sellingDraft.value = result.sellingPoint
      patch.sellingPoint = result.sellingPoint
    }
    if (tagDraft.value.length === 0 && result.suggestedTagIds.length > 0) {
      tagDraft.value = [...result.suggestedTagIds]
      patch.targetHealthTags = [...result.suggestedTagIds]
    }
    if (badgeDraft.value.length === 0 && result.suggestedCoverBadgeIds.length > 0) {
      badgeDraft.value = [...result.suggestedCoverBadgeIds]
      patch.badgeHealthTagIds = [...result.suggestedCoverBadgeIds]
    }
    if (Object.keys(patch).length > 0) {
      await enqueueDraftPatch(patch)
    }
    ElMessage.success('已生成合规卖点并存入发布草稿')
  } catch (err) {
    ElMessage.error(getApiErrorMessage(err, 'AI 生成卖点失败，请重试'))
  } finally {
    generatingCopywriting.value = false
  }
}

function openRegenerateReleaseDialog(): void {
  regenerateFields.value = [...ALL_RELEASE_FIELDS]
  regenerateDialogVisible.value = true
}

async function handleAutofillRelease(): Promise<void> {
  if (!props.seriesId || autofillingRelease.value) return
  autofillingRelease.value = true
  try {
    await flushDraftSaves().catch(() => undefined)
    const res = await recipeDesignerApi.autofillSeriesRelease(props.seriesId, {
      overwrite: false
    })
    await loadReadiness()
    emit('saved')
    const filled = res.filledFields.length
    if (res.errors.length > 0) {
      ElMessage.warning(
        `已补齐 ${filled} 项，另有 ${res.errors.length} 项失败：${res.errors.map((e) => e.message).join('；')}`
      )
    } else if (filled > 0) {
      ElMessage.success(`已一键补齐 ${filled} 项系列展示资料并存入草稿`)
    } else {
      ElMessage.info('系列展示资料已齐备，无需补齐')
    }
  } catch (err) {
    ElMessage.error(getApiErrorMessage(err, '一键补齐系列资料失败'))
  } finally {
    autofillingRelease.value = false
  }
}

async function confirmRegenerateRelease(): Promise<void> {
  if (!props.seriesId || autofillingRelease.value || regenerateFields.value.length === 0) {
    return
  }
  autofillingRelease.value = true
  try {
    await flushDraftSaves().catch(() => undefined)
    const res = await recipeDesignerApi.autofillSeriesRelease(props.seriesId, {
      overwrite: true,
      fields: [...regenerateFields.value]
    })
    regenerateDialogVisible.value = false
    await loadReadiness()
    emit('saved')
    if (res.errors.length > 0) {
      ElMessage.warning(
        `已重新生成 ${res.filledFields.length} 项，失败 ${res.errors.length} 项：${res.errors.map((e) => e.message).join('；')}`
      )
    } else {
      ElMessage.success(`已按最新配方重新生成 ${res.filledFields.length} 项并写入草稿`)
    }
  } catch (err) {
    ElMessage.error(getApiErrorMessage(err, '按最新配方重新生成失败'))
  } finally {
    autofillingRelease.value = false
  }
}

async function handleRelease(): Promise<void> {
  const value = readiness.value
  if (!value || publishing.value) return
  const lines = changeRows.value.map((row) => `${row.label}：${row.text}`)
  try {
    await ElMessageBox.confirm(
      `${lines.join('\n')}\n\n发布后顾客立刻看到，这一版不能撤回；改错只能再发一版。`,
      '发布这一版？',
      { type: 'warning', confirmButtonText: '确认发布', cancelButtonText: '取消' }
    )
  } catch {
    return
  }

  publishing.value = true
  try {
    // 发布前把排队中的草稿全部写完：最后一笔改动也必须进这一版
    try {
      await flushDraftSaves()
    } catch {
      ElMessage.error('还有草稿没保存成功，先按提示重试保存再发布')
      return
    }

    // 自动把通过阶段体检的未入库草稿定稿写入系列仓库，省去单独「入仓检查」步骤
    for (const row of autoStageCandidates.value) {
      if (!row.stage.designDraftId) continue
      const reviewNote = String(stageReviewNotes[row.stage.stageCode] ?? '').trim() || undefined
      try {
        await recipeDesignerApi.publishDraft(row.stage.designDraftId, {
          name: effectiveName.value,
          ...(reviewNote ? { reviewNote } : {})
        })
      } catch (stageErr) {
        const msg = getApiErrorMessage(stageErr, `「${row.stage.label}」自动入库失败`)
        // 若草稿相对已发布版本无任何实质改动，允许跳过直接走发布
        if (msg.includes('没有改动') || msg.includes('没有变化')) {
          continue
        }
        ElMessage.error(`「${row.stage.label}」入库失败：${msg}`)
        await loadReadiness()
        return
      }
    }

    const result = await recipeDesignerApi.releaseSeries(props.seriesId, {
      expectedDraftUpdatedAt: expectedUpdatedAt.value
    })
    ElMessage.success(
      result.releasedStageCodes.length > 0
        ? `已发布，覆盖 ${result.releasedStageCodes.length} 个阶段`
        : '发布设置已生效'
    )
    emit('released', result)
    visible.value = false
  } catch (releaseError) {
    const conflict =
      (releaseError as { response?: { status?: number } })?.response?.status === 409
    ElMessage.error(
      conflict
        ? '草稿刚被其他人改过，已阻止发布；请关闭抽屉重新打开确认最新内容'
        : getApiErrorMessage(releaseError, '发布失败，请按提示修正后重试')
    )
    if (conflict) {
      try {
        await refreshReadiness()
      } catch {
        // 保留原 409 提示
      }
    }
  } finally {
    publishing.value = false
  }
}

async function handleUnpublish(): Promise<void> {
  if (!props.seriesId || unpublishing.value) return
  try {
    await ElMessageBox.confirm(
      `下架后顾客立即看不到「${props.seriesName || '这条产品线'}」，所有已发布阶段变回草稿；设计稿和历史版本都会保留。确定下架吗？`,
      '下架整个系列',
      { type: 'warning', confirmButtonText: '确认下架', cancelButtonText: '取消' }
    )
  } catch {
    return
  }
  unpublishing.value = true
  try {
    const result = await recipeDesignerApi.unpublishSeries(props.seriesId)
    ElMessage.success('系列已下架')
    emit('updated', result)
    await loadReadiness()
  } catch (unpublishError) {
    ElMessage.error(getApiErrorMessage(unpublishError, '下架失败，请重试'))
  } finally {
    unpublishing.value = false
  }
}

async function handleBeforeClose(done: () => void): Promise<void> {
  // 草稿是实时保存的，关闭不需要拦截；但排队中的保存要等它落地再关
  try {
    await flushDraftSaves()
  } catch {
    // 保存失败：明确告诉管理员关闭会丢哪一次修改，由他决定
    try {
      await ElMessageBox.confirm(
        '有草稿没保存成功，关闭会丢失这次的修改。建议先重试保存；确定要关闭吗？',
        '草稿还没保存成功',
        {
          type: 'warning',
          confirmButtonText: '放弃修改并关闭',
          cancelButtonText: '继续编辑'
        }
      )
    } catch {
      return
    }
  }
  done()
}

watch(
  () => [props.modelValue, props.seriesId] as const,
  ([open]) => {
    // AI 封面的状态只在「当前这一次打开 / 这个系列」内有效：
    // 关闭、重新打开、切换系列都要清掉旧预览 / 旧错误。
    aiCoverRequestSeq += 1
    aiCoverGenerating.value = false
    if (aiCoverCandidates.value.length > 0) {
      for (const candidate of aiCoverCandidates.value) {
        void recipeDesignerApi
          .discardAiCoverPreview(candidate.url, 'PREVIEW_DISCARDED')
          .catch(() => undefined)
      }
    }
    aiCoverCandidates.value = []
    aiCoverSelectedUrl.value = ''
    aiCoverError.value = ''
    aiCoverAvailable.value = null
    coverPreviewUrl.value = ''
    pendingCoverUrl.value = ''

    if (!open) {
      readiness.value = null
      editing.value = false
      draftSavedAt.value = null
      draftSaveError.value = ''
      expectedUpdatedAt.value = null
      loading.value = false
      error.value = ''
      expandedStepsStageCode.value = null
      for (const k of Object.keys(stageDraftReadinessMap)) delete stageDraftReadinessMap[k]
      for (const k of Object.keys(stageCheckSelectedMap)) delete stageCheckSelectedMap[k]
      return
    }
    readiness.value = null
    editing.value = false
    draftSavedAt.value = null
    draftSaveError.value = ''
    expectedUpdatedAt.value = null
    error.value = ''
    expandedStepsStageCode.value = null
    for (const k of Object.keys(stageDraftReadinessMap)) delete stageDraftReadinessMap[k]
    for (const k of Object.keys(stageCheckSelectedMap)) delete stageCheckSelectedMap[k]
    void loadReadiness()
    if (isAdmin.value) void loadAiCoverAvailability()
  },
  { immediate: true }
)

defineExpose({ loadReadiness })
</script>

<style scoped>
.sr-head { display: flex; align-items: center; gap: 12px; }
.sr-head__text { display: flex; flex-direction: column; gap: 2px; min-width: 0; flex: 1; }
.sr-head__title { font-size: 16px; font-weight: 600; color: #303133; }
.sr-head__sub { font-size: 12px; color: #909399; }
.sr-loading { padding: 12px 0; }
.sr-error { display: flex; flex-direction: column; gap: 12px; align-items: flex-start; }
.sr { display: flex; flex-direction: column; gap: 18px; }

.sr-notice {
  display: flex; align-items: center; gap: 8px;
  padding: 10px 14px; border-radius: 8px;
  background: #fdf6ec; border: 1px solid #f5dab1;
  font-size: 13px; color: #303133;
}
.sr-notice__icon { color: #e6a23c; }

.sr-sec { display: flex; flex-direction: column; gap: 10px; }
.sr-sec__head { display: flex; align-items: center; justify-content: space-between; }
.sr-sec__title { margin: 0; font-size: 14px; font-weight: 600; color: #303133; }

.sr-chg { display: flex; align-items: baseline; gap: 10px; font-size: 13px; line-height: 1.6; }
.sr-chg__label { width: 64px; flex: none; font-size: 12px; color: #909399; }
.sr-chg__text { color: #303133; }

.sr-look { display: flex; align-items: flex-start; gap: 16px; padding: 12px; border-radius: 8px; background: #fafafa; }
.sr-cover-upload :deep(.el-upload) { display: block; }
.sr-cover {
  position: relative; width: 176px; height: 99px; border-radius: 8px;
  overflow: hidden; background: #f0f2f5; cursor: pointer;
}
.sr-cover img { width: 100%; height: 100%; object-fit: cover; display: block; }
.sr-cover__empty { display: flex; align-items: center; justify-content: center; height: 100%; font-size: 12px; color: #a8abb2; }
.sr-cover__badge {
  position: absolute; left: 8px; bottom: 8px; max-width: calc(100% - 16px);
  padding: 2px 6px; border-radius: 4px; background: rgba(0, 0, 0, .55);
  color: #fff; font-size: 11px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}
.sr-cover__mask { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; background: rgba(0, 0, 0, .45); color: #fff; font-size: 12px; }
.sr-cover__change { display: inline-block; margin-top: 8px; }

.sr-look__info { min-width: 0; padding-top: 2px; }
.sr-look__name { font-size: 15px; font-weight: 600; color: #303133; }
.sr-look__selling { margin-top: 6px; font-size: 13px; color: #606266; }
.sr-look__selling.is-empty { color: #c0c4cc; }
.sr-look__badges { margin-top: 8px; display: flex; gap: 6px; }

.sr-edit { margin-top: 12px; padding: 14px; border: 1px solid #ebeef5; border-radius: 8px; background: #fafafa; }
.sr-edit__head { display: flex; align-items: center; justify-content: space-between; font-size: 12px; color: #909399; margin-bottom: 12px; }
.sr-edit__state { color: #b1b3b8; }
.sr-edit__error { margin-bottom: 12px; }

.sr-field { display: flex; align-items: flex-start; gap: 10px; margin-bottom: 12px; }
.sr-field:last-child { margin-bottom: 0; }
.sr-field__label { width: 72px; flex: none; font-size: 13px; color: #606266; line-height: 32px; }
.sr-field__body { flex: 1; min-width: 0; }
.sr-select { width: 100%; }
.sr-hint { margin-top: 4px; font-size: 12px; color: #909399; display: block; }

.sr-blank { display: flex; align-items: baseline; gap: 8px; font-size: 13px; color: #606266; }
.sr-blank__label { font-size: 12px; color: #909399; }
.sr-blank__sep { color: #dcdfe6; }
.sr-link { color: #409eff; font-size: 13px; cursor: pointer; }

.sr-foot { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
.sr-foot__tip { font-size: 12px; color: #909399; }
.sr-foot__actions { display: flex; align-items: center; gap: 10px; }

.series-release__ai-cover-actions { margin-top: 8px; display: flex; align-items: center; gap: 6px; }
.sr-ai-bar {
  display: flex; align-items: center; justify-content: space-between; gap: 12px;
  padding: 10px 14px; border-radius: 8px;
  background: #f4f8ff; border: 1px solid #d9ecff;
}
.sr-ai-bar__title { font-size: 13px; font-weight: 500; color: #303133; }
.sr-ai-bar__actions { display: flex; align-items: center; gap: 8px; flex: none; }
.sr-copy-actions { display: flex; align-items: center; gap: 6px; margin-bottom: 6px; }
.sr-regen-body { display: flex; flex-direction: column; gap: 12px; }
.sr-regen-tip { margin: 0; font-size: 12.5px; color: #606266; line-height: 1.5; }
.sr-regen-list { display: flex; flex-direction: column; gap: 10px; }
.sr-regen-item {
  display: flex; align-items: flex-start; height: auto; margin-right: 0;
  padding: 8px 10px; border: 1px solid #ebeef5; border-radius: 6px;
}
.sr-regen-item__title { display: block; font-weight: 600; font-size: 13px; color: #303133; }
.sr-regen-item__desc { display: block; font-size: 12px; color: #909399; margin-top: 2px; }
.series-release__ai-preview {
  margin-top: 12px; padding: 12px; border: 1px solid #dbe6ff;
  background: #f7f9ff; border-radius: 8px;
}
.series-release__ai-candidates { display: flex; gap: 10px; flex-wrap: wrap; }
.series-release__ai-candidate {
  position: relative;
  width: 176px; padding: 6px; border: 2px solid transparent; border-radius: 8px;
  background: #fff; cursor: pointer;
}
.series-release__ai-candidate-badge {
  position: absolute; top: 10px; left: 10px; z-index: 1;
  padding: 1px 6px; border-radius: 999px;
  background: rgba(30, 58, 47, 0.88); color: #fff;
  font-size: 10px; line-height: 1.5;
}
.series-release__ai-candidate.is-active { border-color: #409eff; }
.series-release__ai-candidate-image {
  width: 160px; height: 90px; object-fit: cover; border-radius: 6px; display: block;
}
.series-release__ai-candidate-label { display: block; margin-top: 4px; font-size: 11px; color: #606266; }
.series-release__ai-preview-actions { display: flex; gap: 8px; margin-top: 10px; }
.series-release__ai-error {
  display: flex; align-items: center; gap: 10px; margin-top: 8px;
  font-size: 12px; color: #f56c6c;
}
.sr-sec__title-row { display: flex; align-items: baseline; gap: 10px; }
.sr-sec__sub { font-size: 12px; color: #909399; }
.sr-stages-empty {
  padding: 12px; border-radius: 8px; background: #fafafa;
  border: 1px dashed #dcdfe6; font-size: 12.5px; color: #909399;
}
.sr-stage-list { display: flex; flex-direction: column; gap: 8px; }
.sr-stage-card {
  padding: 10px 12px; border-radius: 8px; border: 1px solid #e4e7ed;
  background: #fff; display: flex; flex-direction: column; gap: 8px;
}
.sr-stage-card.is-ready { border-color: #c2e7b0; background: #fafdf8; }
.sr-stage-card.is-blocked { border-color: #fbc4c4; background: #fff9f9; }
.sr-stage-card__top {
  display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap;
}
.sr-stage-card__left { display: flex; align-items: center; gap: 8px; min-width: 0; }
.sr-stage-card__name { font-size: 13px; font-weight: 600; color: #303133; }
.sr-stage-card__actions { display: flex; align-items: center; gap: 4px; flex-shrink: 0; }
.sr-stage-issues { display: flex; flex-direction: column; gap: 4px; }
.sr-stage-issue {
  display: flex; align-items: center; justify-content: space-between; gap: 8px;
  font-size: 12px; line-height: 1.45; padding: 4px 8px; border-radius: 4px;
}
.sr-stage-issue--error { background: #fef0f0; color: #c45656; }
.sr-stage-issue--warn { background: #fdf6ec; color: #b88230; }
.sr-stage-issue__text { flex: 1; min-width: 0; }
.sr-stage-review { display: flex; flex-direction: column; gap: 4px; }
.sr-stage-review__label { font-size: 12px; font-weight: 500; color: #e6a23c; }
.sr-req { color: #f56c6c; }
.sr-stage-steps-box {
  padding: 10px; border-radius: 6px; background: #f8fafc; border: 1px solid #e4e7ed;
}
.series-release__cover-preview-large { width: 100%; border-radius: 8px; display: block; }
</style>
