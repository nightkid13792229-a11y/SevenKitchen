<template>
  <div class="catalog-insight-panel">
    <div v-if="loading && !insight" v-loading="true" class="panel-loading" />

    <template v-else-if="insight">
      <!-- 区块 1：货架定位与防撞车（开配第 1 步置顶） -->
      <div class="panel-section positioning-card" data-testid="catalog-mode-badge">
        <div class="positioning-head">
          <el-tooltip
            :content="
              effectiveCatalogMode === 'SPECIAL'
                ? '关联特殊健康需求分类，营养评估同步执行加严约束，并写入 C 端营养报告。'
                : '按 FEDIAF 通用营养标准配比；无疾病特异加严约束。'
            "
            placement="top"
          >
            <el-tag
              size="small"
              :type="effectiveCatalogMode === 'SPECIAL' ? 'warning' : 'success'"
              effect="light"
              class="mode-badge-tag"
            >
              {{
                effectiveCatalogMode === 'SPECIAL'
                  ? '特殊健康需求 · 含加严约束'
                  : '常规通用 · FEDIAF'
              }}
            </el-tag>
          </el-tooltip>
          <el-button
            size="small"
            text
            type="primary"
            class="positioning-edit-btn"
            :loading="loadingTaxonomy"
            data-testid="edit-taxonomy-btn"
            @click="openTaxonomyDialog"
          >
            修改分类
          </el-button>
        </div>

        <div class="shelf-meta-block">
          <div class="shelf-meta-label">需求分类</div>
          <div v-if="insight.taxonomy.links.length" class="tag-wrap">
            <el-tag
              v-for="link in insight.taxonomy.links"
              :key="`${link.kindId}-${link.nodeId}`"
              size="small"
              effect="plain"
              type="primary"
            >
              {{ link.nodePath }}
            </el-tag>
          </div>
          <div v-else class="taxonomy-empty-callout">
            <span>暂未归类（设置分类后便于同货架食材去重与定位）</span>
            <el-button
              size="small"
              type="primary"
              :loading="loadingTaxonomy"
              @click="openTaxonomyDialog"
            >
              立即设置
            </el-button>
          </div>
        </div>

        <!-- 同分类防撞车（默认折叠 1 行结论，可展开看摘要，或弹窗横向对比原料项） -->
        <div
          v-if="peerNodesWithRecipes.length"
          class="peer-clash-box"
          :class="{
            'is-clash': peerOverlap.clashes.length > 0,
            'is-clear': peerOverlap.clashes.length === 0 && Boolean(peerOverlap.primaryFoodLabel)
          }"
          data-testid="peer-clash-summary"
        >
          <div
            class="peer-clash-summary"
            role="button"
            tabindex="0"
            @click="peersExpanded = !peersExpanded"
            @keydown.enter="peersExpanded = !peersExpanded"
          >
            <span class="peer-clash-summary__text">{{ peerOverlapHeadline }}</span>
            <span class="peer-clash-summary__actions">
              <el-button
                size="small"
                text
                type="primary"
                class="peer-compare-btn"
                data-testid="peer-compare-dialog-btn"
                @click.stop="peerCompareDialogVisible = true"
              >
                原料对比
              </el-button>
              <span class="peer-clash-summary__toggle">
                {{ peersExpanded ? '收起 ▴' : '对照 ▾' }}
              </span>
            </span>
          </div>

          <div v-if="peersExpanded" class="peers-block" data-testid="peer-clash-list">
            <div
              v-for="group in peerNodesWithRecipes"
              :key="group.nodeId"
              class="peer-group"
            >
              <div class="peer-group__head">
                <span>{{ group.nodePath }}</span>
                <span class="peer-group__count">共 {{ group.total }} 款</span>
              </div>
              <div class="peer-list">
                <div
                  v-for="peer in visiblePeersForGroup(group)"
                  :key="peer.seriesId"
                  class="peer-row"
                  :class="{ 'is-clashed': clashedSeriesIdSet.has(peer.seriesId) }"
                >
                  <div class="peer-row__name">
                    <span>{{ peer.name }}</span>
                    <el-tag
                      v-if="clashedSeriesIdSet.has(peer.seriesId)"
                      size="small"
                      type="warning"
                      effect="light"
                      class="peer-status-tag"
                    >
                      主蛋白重复
                    </el-tag>
                    <el-tag
                      v-else-if="peer.status === 'PUBLIC'"
                      size="small"
                      type="success"
                      effect="plain"
                      class="peer-status-tag"
                    >
                      在架
                    </el-tag>
                    <el-tag
                      v-else
                      size="small"
                      type="info"
                      effect="plain"
                      class="peer-status-tag"
                    >
                      草稿
                    </el-tag>
                  </div>
                  <div class="peer-row__ingredients">
                    <template v-if="peer.mainProteins.length || peer.mainCarbs.length">
                      <span
                        v-if="peer.mainProteins.length"
                        class="peer-chip peer-chip--protein"
                        :class="{ 'is-clashed': clashedSeriesIdSet.has(peer.seriesId) }"
                      >
                        主蛋白：{{ peer.mainProteins.join(' / ') }}
                      </span>
                      <span v-if="peer.mainCarbs.length" class="peer-chip peer-chip--carb">
                        碳水：{{ peer.mainCarbs.join(' / ') }}
                      </span>
                    </template>
                    <span v-else-if="peer.topIngredients.length" class="peer-chip">
                      {{ peer.topIngredients.slice(0, 3).join('、') }}
                    </span>
                  </div>
                </div>
              </div>
              <el-button
                v-if="group.peers.length > DEFAULT_VISIBLE_PEERS"
                size="small"
                text
                type="primary"
                class="peer-more-btn"
                data-testid="peer-expand-all-btn"
                @click.stop="toggleGroupExpanded(group.nodeId)"
              >
                {{
                  expandedPeerGroups[group.nodeId]
                    ? '收起部分'
                    : `展开全部 ${group.peers.length} 款 ▾`
                }}
              </el-button>
            </div>
          </div>
        </div>
        <div v-else class="empty-tip-inline">
          归类后自动对照同分类在架食谱主蛋白防撞车。
        </div>
      </div>

      <!-- 区块 2A：置顶当前营养方案（仅特殊需求正式加严约束时展示） -->
      <div v-if="activePlan" class="panel-section active-plan-pin">
        <div class="section-title">
          <span>📌 当前营养方案</span>
          <div class="active-plan-actions">
            <el-tag
              size="small"
              :type="activePlan.confirmedAt ? 'success' : 'warning'"
              effect="plain"
            >
              {{ activePlan.confirmedAt ? '已确认生效' : '待确认' }}
            </el-tag>
            <el-button
              v-if="activePlan.rationale || activePlan.inheritedFrom"
              size="small"
              text
              type="primary"
              class="plan-overview-btn"
              @click="planOverviewVisible = true"
            >
              方案总览
            </el-button>
            <el-button
              v-if="props.draftId"
              size="small"
              text
              type="primary"
              data-testid="edit-clinical-plan-btn"
              @click="clinicalPlanDialogVisible = true"
            >
              编辑目标
            </el-button>
          </div>
        </div>
        <div class="fact-value">{{ activePlan.summary }}</div>
        <div v-if="activePlan.constraints?.length" class="plan-chip-list">
          <button
            v-for="c in activePlan.constraints"
            :key="`${c.key}-${c.label}`"
            type="button"
            class="plan-chip-btn"
            title="点击查看设立依据与结论依据"
            @click="openNumericConstraintDetail(c)"
          >
            <el-tag
              size="small"
              type="warning"
              effect="light"
              class="plan-chip plan-chip--clickable"
            >
              <span>{{ c.label }} {{ formatPlanConstraintRange(c) }}</span>
              <span class="plan-chip__info" aria-hidden="true">ⓘ</span>
            </el-tag>
          </button>
        </div>
        <div v-if="activePlan.nonNutrient?.length" class="plan-nonnutrient-list">
          <div
            v-for="n in activePlan.nonNutrient"
            :key="`${n.key}-${n.label}`"
            class="plan-nonnutrient-item plan-nonnutrient-item--clickable"
            role="button"
            tabindex="0"
            title="点击查看设立依据与结论依据"
            @click="openNonNutrientConstraintDetail(n)"
            @keydown.enter="openNonNutrientConstraintDetail(n)"
          >
            <span class="plan-nonnutrient-label">{{ n.label }}：</span>
            <span class="plan-nonnutrient-value">{{ n.value }}{{ n.unit || '' }}</span>
            <span v-if="n.note" class="plan-nonnutrient-note">（{{ n.note }}）</span>
            <span class="plan-nonnutrient-detail-cue">详情</span>
          </div>
        </div>
      </div>

      <div
        v-else-if="props.draftId"
        class="panel-section clinical-plan-empty-bar"
      >
        <span class="clinical-plan-empty-label">当前按标准 FEDIAF 评估</span>
        <el-button
          size="small"
          text
          type="primary"
          data-testid="create-clinical-plan-btn"
          @click="clinicalPlanDialogVisible = true"
        >
          + 设置特殊营养目标
        </el-button>
      </div>

      <ClinicalPlanEditorDialog
        v-if="props.draftId && !props.readOnly"
        v-model="clinicalPlanDialogVisible"
        :draft-id="props.draftId"
        :content-revision="props.contentRevision"
        :initial-plan="activePlan"
        @updated="handleClinicalPlanUpdated"
      />

      <!-- 区块 3：本系列 5 阶段进度 -->
      <div class="panel-section stages-section">
        <div class="section-title">
          <span>📋 本系列 5 阶段</span>
          <div class="stages-header-meta">
            <el-button
              size="small"
              link
              type="primary"
              data-testid="stage-compare-btn"
              @click="stageCompareDialogVisible = true"
            >
              5 阶段对比
            </el-button>
            <span class="stages-progress-text">已入仓 {{ readyStageCount }}/5</span>
            <el-tag
              size="small"
              :type="insight.series.businessStatus === 'PUBLIC' ? 'success' : 'info'"
              effect="plain"
            >
              {{ insight.series.businessStatusLabel }}
            </el-tag>
          </div>
        </div>

        <!-- 情景感知单条行动卡：当前阶段为空且推荐样板就绪 → 一键复制并让 AI 微调 -->
        <div
          v-if="isCurrentStageEmpty && recommendedStage && recommendedStage.itemCount > 0"
          class="template-recommend-card"
          data-testid="stage-action-card"
        >
          <div class="template-recommend-card__head">
            <span class="template-recommend-card__badge">推荐样板</span>
            <span class="template-recommend-card__name">{{ recommendedStageShortLabel }}</span>
            <span class="template-recommend-card__meta">
              {{ recommendedStage.foodCount }}食材 · {{ recommendedStage.supplementCount }}补剂
            </span>
          </div>
          <div v-if="recommendedStage.topFoods.length" class="template-recommend-card__foods">
            主料：{{ recommendedStage.topFoods.join('、') }}
          </div>
          <div class="template-recommend-card__actions">
            <el-button
              size="small"
              type="primary"
              :loading="copyingFromStage === recommendedStage.lifeStage"
              :disabled="Boolean(copyingFromStage)"
              class="template-recommend-card__btn"
              data-testid="copy-only-btn"
              @click="copyIngredientsFromStage(recommendedStage)"
            >
              一键复制「{{ recommendedStageShortLabel }}」原料
            </el-button>
          </div>
        </div>

        <!-- 当前阶段为空且推荐样板未设计 → 单条轻提示 -->
        <div
          v-else-if="isCurrentStageEmpty && recommendedStage && recommendedStage.itemCount === 0"
          class="template-missing-tip"
          data-testid="stage-action-card"
        >
          <span>推荐样板「{{ recommendedStageShortLabel }}」尚未设计，建议先完成它再复制回来微调。</span>
          <el-button
            size="small"
            link
            type="primary"
            @click="emit('switch-stage', recommendedStage.lifeStage)"
          >
            先去设计 →
          </el-button>
        </div>

        <!-- 当前阶段为空且本身为主样板起点 → 1 条简洁起步提示 -->
        <div
          v-else-if="isCurrentStageEmpty && insight.currentStage.templateHint"
          class="template-hint-box"
          data-testid="stage-action-card"
        >
          {{ insight.currentStage.templateHint }}
        </div>

        <!-- 当前阶段已有原料 → 隐藏“去先做样板”的劝退提示，改为极简正向提示 -->
        <div
          v-else-if="!isCurrentStageEmpty"
          class="stage-filled-note"
          data-testid="stage-filled-note"
        >
          {{
            hasEmptySiblingStage
              ? '本阶段已配料，可切换到空白阶段一键复制复用。'
              : '本系列 5 个阶段均已配料，可核对各阶段达标状态并发布。'
          }}
        </div>

        <!-- 5 阶段紧凑清单：短名不折行 + 达标/方案信号 + 一键切换/复制 -->
        <div class="stage-list">
          <div
            v-for="stage in insight.stages"
            :key="stage.lifeStage"
            class="stage-row"
            :class="{
              'is-current': stage.lifeStage === insight.currentStage.lifeStage,
              'is-recommended': stage.isRecommendedTemplate
            }"
          >
            <div
              class="stage-row__main"
              role="button"
              tabindex="0"
              :title="stage.label"
              @click="handleStageRowClick(stage)"
              @keydown.enter="handleStageRowClick(stage)"
            >
              <div class="stage-row__top">
                <span class="stage-row__label">
                  <span
                    class="stage-dot"
                    :class="stageDotClass(stage)"
                    aria-hidden="true"
                  />
                  <span class="stage-row__name">
                    {{ formatShortLifeStageLabel(stage.lifeStage, stage.label) }}
                  </span>
                  <span
                    v-if="stage.lifeStage === insight.currentStage.lifeStage"
                    class="stage-current-pill"
                  >当前</span>
                  <span
                    v-else-if="stage.isRecommendedTemplate"
                    class="stage-template-pill"
                  >样板</span>
                </span>
                <span class="stage-row__badges">
                  <span
                    v-if="stage.isCompliant === true"
                    class="stage-signal stage-signal--ok"
                    data-testid="stage-compliant-badge"
                    title="营养评估已达标"
                  >✓达标</span>
                  <span
                    v-else-if="stage.itemCount > 0 && stage.isCompliant === false"
                    class="stage-signal stage-signal--warn"
                    title="营养评估尚有未达标项"
                  >待达标</span>
                  <span
                    v-if="stage.hasConfirmedPlan"
                    class="stage-signal stage-signal--plan"
                    data-testid="stage-plan-badge"
                    title="已确认特殊健康营养方案"
                  >含方案</span>
                  <el-tag
                    size="small"
                    :type="stageStatusTagType(stage.status)"
                    effect="plain"
                    class="stage-status-tag"
                  >
                    {{ compactStageStatusLabel(stage) }}
                  </el-tag>
                </span>
              </div>
              <div class="stage-row__sub">
                <span v-if="stage.topFoods.length" class="stage-row__foods">
                  {{ stage.topFoods.join(' · ') }}
                </span>
                <span v-else class="stage-row__foods is-empty">
                  暂未配料
                </span>
                <el-button
                  v-if="stage.lifeStage !== insight.currentStage.lifeStage && stage.itemCount > 0"
                  size="small"
                  text
                  type="primary"
                  class="stage-copy-btn"
                  :loading="copyingFromStage === stage.lifeStage"
                  :disabled="Boolean(copyingFromStage)"
                  title="将该阶段的原料复制到当前阶段草稿"
                  @click.stop="copyIngredientsFromStage(stage)"
                >
                  复制原料
                </el-button>
              </div>
            </div>
          </div>
        </div>

        <!-- 收尾总出口：系列发布与上架资料 -->
        <button
          type="button"
          class="series-release-entry"
          data-testid="open-series-release-btn"
          @click="emit('open-series-release')"
        >
          <span class="series-release-entry__label">产品线发布与上架资料</span>
          <span
            class="series-release-entry__status"
            :class="missingRelease.count > 0 ? 'is-missing' : 'is-ready'"
          >
            <template v-if="missingRelease.count > 0">
              缺 {{ missingRelease.count }} 项（{{ missingRelease.labels.slice(0, 2).join('/') }}）→
            </template>
            <template v-else>
              资料齐备 →
            </template>
          </span>
        </button>
      </div>

      <!-- 区块 4：参考爱犬（可选，默认折叠，标题直显每日喂食克数） -->
      <div class="panel-section panel-section--collapse">
        <el-collapse v-model="openOptionalSections">
          <el-collapse-item name="refDog" :title="referenceDogTitle">
            <div v-if="refDogInsight" class="ref-dog-box">
              <div class="ref-dog-head">
                <span class="ref-dog-name">🐶 {{ refDogInsight.dog.name }}</span>
                <el-button size="small" text type="primary" @click="openDogPicker">
                  更换
                </el-button>
              </div>
              <div class="ref-dog-meta">
                {{ refDogSummary }}
              </div>
              <div class="ref-dog-energy">
                <span>每日参考能量：{{ refDogEnergyText }}</span>
                <span v-if="refDogDailyGrams" class="ref-dog-grams">≈ {{ refDogDailyGrams }} g/天</span>
              </div>
            </div>
            <div v-else class="ref-dog-empty">
              <span>产品线设计不依赖个体狗狗；如需换算示例喂食克数，可选一只参考爱犬。</span>
              <el-button size="small" type="primary" plain @click="openDogPicker">
                选择参考爱犬
              </el-button>
            </div>
          </el-collapse-item>
          <el-collapse-item name="ingredientStats" title="📊 全货架 11 大类食材频次">
            <div v-loading="ingredientStatsLoading" class="ingredient-stats-box">
              <div v-if="!ingredientStatsLoaded" class="ingredient-stats-empty">
                <el-button size="small" plain type="primary" @click="loadIngredientStats">
                  查看全货架食材冷热分布
                </el-button>
              </div>
              <template v-else-if="ingredientStatsCategories.length > 0">
                <div class="ingredient-stats-head">
                  <span>
                    在售 {{ ingredientStatsPublishedCount }} 个系列<template v-if="ingredientStatsDraftCount > 0"> · 近草稿 {{ ingredientStatsDraftCount }} 个</template>
                  </span>
                  <el-button size="small" link type="primary" @click="loadIngredientStats">刷新</el-button>
                </div>
                <div v-if="ingredientStatsOverused.length > 0" class="ingredient-stats-cat">
                  <div class="ingredient-stats-cat__name">高频避重提醒</div>
                  <div class="ingredient-stats-chips">
                    <el-tag
                      v-for="alert in ingredientStatsOverused.slice(0, 6)"
                      :key="alert.ingredientId"
                      size="small"
                      type="warning"
                      effect="light"
                    >
                      {{ alert.name }} ×{{ alert.usedCount }} ({{ alert.ratioPercent }}%)
                    </el-tag>
                  </div>
                </div>
                <div
                  v-for="cat in ingredientStatsCategories"
                  :key="cat.category11"
                  class="ingredient-stats-cat"
                >
                  <div class="ingredient-stats-cat__name">{{ cat.category11 }}</div>
                  <div v-if="cat.usedRanking.length > 0" class="ingredient-stats-chips">
                    <el-tag
                      v-for="item in cat.usedRanking.slice(0, 6)"
                      :key="item.ingredientId"
                      size="small"
                      :type="item.usedCount >= 4 ? 'warning' : 'info'"
                      effect="plain"
                    >
                      {{ item.name }} ×{{ item.usedCount }}<template v-if="item.draftUsedCount > 0">+{{ item.draftUsedCount }}草</template>
                    </el-tag>
                  </div>
                  <div v-if="cat.underusedCandidates.length > 0" class="ingredient-stats-cold">
                    冷门可用：{{ cat.underusedCandidates.slice(0, 4).map((c) => c.name).join('、') }}
                  </div>
                </div>
              </template>
              <div v-else class="ingredient-stats-empty">暂无统计数据</div>
            </div>
          </el-collapse-item>
        </el-collapse>
      </div>
    </template>

    <div v-else class="empty-tip">
      <div>暂无系列定位信息</div>
      <el-button size="small" text type="primary" @click="loadInsight">重试</el-button>
    </div>

    <!-- 方案总览弹窗 -->
    <el-dialog
      v-model="planOverviewVisible"
      title="当前营养方案总览"
      width="560px"
      append-to-body
    >
      <div v-if="activePlan" class="plan-overview-body">
        <div v-if="activePlan.inheritedFrom?.name" class="plan-overview-origin">
          约束沿用自「{{ activePlan.inheritedFrom.name }}」
        </div>
        <div class="plan-overview-section">
          <div class="plan-overview-section__title">方案定位</div>
          <div class="plan-overview-section__text">{{ activePlan.summary }}</div>
        </div>
        <div v-if="activePlan.rationale" class="plan-overview-section">
          <div class="plan-overview-section__title">核心判断与取舍</div>
          <div class="plan-overview-section__text plan-overview-section__text--pre">
            {{ activePlan.rationale }}
          </div>
        </div>
      </div>
    </el-dialog>

    <!-- 约束双板块依据弹窗（设立依据 + 结论依据/文献原文/中文直译） -->
    <el-dialog
      v-model="constraintDetailVisible"
      :title="constraintDetail?.title || '约束依据详情'"
      width="560px"
      append-to-body
    >
      <div v-if="constraintDetail" class="constraint-detail-body">
        <div class="constraint-detail-row">
          <span class="constraint-detail-label">当前目标</span>
          <span class="constraint-detail-value">{{ constraintDetail.targetText }}</span>
          <el-tag
            v-if="constraintDetail.valueSourceGradeBadge"
            size="small"
            :type="constraintDetail.valueSourceGradeBadge.tagType"
            effect="light"
            data-testid="catalog-insight-grounding-grade-badge"
          >
            {{ constraintDetail.valueSourceGradeBadge.label }}
          </el-tag>
          <el-tag
            v-if="constraintDetail.academicReadStatusBadge"
            size="small"
            :type="constraintDetail.academicReadStatusBadge.tagType"
            effect="light"
            data-testid="catalog-insight-grounding-academic-badge"
          >
            {{ constraintDetail.academicReadStatusBadge.label }}
          </el-tag>
          <el-tag
            v-if="constraintDetail.quoteStatusBadge"
            size="small"
            :type="constraintDetail.quoteStatusBadge.tagType"
            effect="light"
            data-testid="catalog-insight-grounding-quote-badge"
          >
            {{ constraintDetail.quoteStatusBadge.label }}
          </el-tag>
        </div>
        <div class="constraint-detail-section">
          <div class="constraint-detail-section__title">一、设立依据</div>
          <div class="constraint-detail-section__text">
            {{ constraintDetail.establishmentBasis || '未单独填写设立依据' }}
          </div>
        </div>
        <div class="constraint-detail-section">
          <div class="constraint-detail-section__title">二、结论依据</div>
          <div v-if="constraintDetail.sourceReference" class="constraint-detail-source">
            来源：{{ constraintDetail.sourceReference }}
          </div>
          <div v-if="constraintDetail.sourceQuote" class="constraint-detail-quote">
            <div class="constraint-detail-quote__label">文献原文</div>
            <div class="constraint-detail-quote__text">{{ constraintDetail.sourceQuote }}</div>
          </div>
          <div v-if="constraintDetail.sourceQuoteZh" class="constraint-detail-quote">
            <div class="constraint-detail-quote__label">中文直译</div>
            <div class="constraint-detail-quote__text">{{ constraintDetail.sourceQuoteZh }}</div>
          </div>
          <div class="constraint-detail-section__text">
            {{ constraintDetail.conclusionBasis || '以本阶段配方定位与评估标准为准' }}
          </div>
        </div>
      </div>
    </el-dialog>

    <!-- 可选参考爱犬弹窗 -->
    <el-dialog v-model="dogPickerVisible" title="设置参考爱犬（可选）" width="460px" append-to-body>
      <el-select
        v-model="dogPickerId"
        filterable
        remote
        clearable
        placeholder="搜索爱犬姓名或品种；清空保存即解除关联"
        :remote-method="searchDogs"
        :loading="dogLoading"
        style="width: 100%"
      >
        <el-option v-for="dog in dogOptions" :key="dog.id" :label="dogLabel(dog)" :value="dog.id" />
      </el-select>
      <div class="form-tip">参考爱犬仅用于换算示例每日喂食克数，不参与产品线配方约束，发布后自动解耦。</div>
      <template #footer>
        <el-button @click="dogPickerVisible = false">取消</el-button>
        <el-button type="primary" :loading="savingDog" @click="saveReferenceDog">保存</el-button>
      </template>
    </el-dialog>

    <!-- 同分类食谱原料对比弹窗 -->
    <PeerIngredientCompareDialog
      v-model="peerCompareDialogVisible"
      :current-series-name="insight?.series?.name"
      :current-stage-label="insight?.currentStage?.label"
      :current-items="props.currentItems"
      :current-fallback-top-foods="currentStageEntry?.topFoods ?? []"
      :peer-groups="peerNodesWithRecipes"
      :clashed-series-ids="clashedSeriesIdSet"
    />

    <!-- 本系列 5 生命阶段横向对比弹窗 -->
    <CatalogStageCompareDialog
      v-model="stageCompareDialogVisible"
      :stages="stageCompareSeeds"
      @switch-stage="(lifeStage: string) => emit('switch-stage', lifeStage)"
    />

    <!-- 内联修改需求分类弹窗（复用二维交叉矩阵） -->
    <TaxonomyClassifyDialog
      v-model="taxonomyDialogVisible"
      :series-ids="[seriesId]"
      :series-name="insight?.series?.name"
      :kinds="taxonomyKinds"
      :initial-node-ids="taxonomyInitialNodeIds"
      :footer-note="
        insight?.series?.businessStatus === 'DRAFT'
          ? '未上架草稿：保存后直接生效（无需先点发布）'
          : undefined
      "
      :success-message="
        insight?.series?.businessStatus === 'DRAFT'
          ? '分类已直接保存生效'
          : undefined
      "
      @saved="handleTaxonomySaved"
    />
  </div>
</template>

<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { recipeDesignerApi, type AgentPlanConstraint } from '@/api/recipeDesigner'
import { recipeTaxonomyApi } from '@/api/recipeTaxonomy'
import { dogApi } from '@/api/dogs'
import {
  formatPlanConstraintBadge,
  formatPlanRange,
  planUnitLabel
} from '@/utils/recipeDesigner/planConstraints'
import {
  academicReadStatusBadge,
  findItemGroundingFlag,
  quoteStatusBadge,
  valueSourceGradeBadge,
  type GroundingBadgeSpec,
  type PlanCitationAudit,
} from '@/utils/recipeDesigner/planGroundingBadges'
import {
  analyzePeerProteinOverlap,
  countMissingReleaseItems,
  extractCurrentFoodNames,
  formatShortLifeStageLabel
} from '@/utils/recipeDesigner/catalogSeriesDisplay'
import { buildAllergyFacts } from '@/utils/recipeDesigner/dogInsight'
import PeerIngredientCompareDialog from './PeerIngredientCompareDialog.vue'
import CatalogStageCompareDialog from './CatalogStageCompareDialog.vue'
import TaxonomyClassifyDialog from './TaxonomyClassifyDialog.vue'
import ClinicalPlanEditorDialog from './ClinicalPlanEditorDialog.vue'
import type {
  CatalogSeriesInsight,
  CatalogSeriesInsightStage,
  CatalogSeriesShelfPeer,
  DesignerItem,
  DogDesignInsight,
  TaxonomyKindView
} from '@/types/recipeDesigner'

const DEFAULT_VISIBLE_PEERS = 4

const props = defineProps<{
  seriesId: string
  draftId?: string
  contentRevision?: number | null
  readOnly?: boolean
  currentItemCount?: number
  currentItems?: DesignerItem[]
  energyDensityKcalPerKg?: number | null
}>()

const emit = defineEmits<{
  (e: 'switch-stage', lifeStage: string): void
  (e: 'copied-ingredients'): void
  (e: 'open-series-release'): void
  (e: 'dog-changed', dogId: string | null): void
  (e: 'taxonomy-updated'): void
  (e: 'clinical-plan-updated'): void
  (e: 'allergens-changed', keywords: string[]): void
}>()

const clinicalPlanDialogVisible = ref(false)
function handleClinicalPlanUpdated() {
  void loadInsight()
  emit('clinical-plan-updated')
}

const loading = ref(false)
const insight = ref<CatalogSeriesInsight | null>(null)
const copyingFromStage = ref<string | null>(null)
const openOptionalSections = ref<string[]>([])
const peersExpanded = ref(false)
const peerCompareDialogVisible = ref(false)
const stageCompareDialogVisible = ref(false)
const ingredientStatsLoading = ref(false)
const ingredientStatsLoaded = ref(false)
const ingredientStatsPublishedCount = ref(0)
const ingredientStatsDraftCount = ref(0)
const ingredientStatsOverused = ref<
  Array<{
    ingredientId: string
    name: string
    category11: string
    usedCount: number
    draftUsedCount: number
    ratioPercent: number
  }>
>([])
const ingredientStatsCategories = ref<
  Array<{
    category11: string
    usedRanking: Array<{
      ingredientId: string
      name: string
      usedCount: number
      draftUsedCount: number
    }>
    underusedCandidates: Array<{
      ingredientId: string
      name: string
      usedCount: number
      draftUsedCount: number
    }>
  }>
>([])

const stageCompareSeeds = computed(() =>
  (insight.value?.stages ?? []).map((stage) => ({
    lifeStage: stage.lifeStage,
    label: stage.label,
    draftId: stage.draftId ?? null,
    statusText: stage.statusLabel || (stage.draftId ? '草稿中' : '未设计'),
    isCurrent: stage.lifeStage === insight.value?.currentStage?.lifeStage
  }))
)

async function loadIngredientStats() {
  if (ingredientStatsLoading.value) return
  ingredientStatsLoading.value = true
  try {
    const res = await recipeDesignerApi.getCatalogIngredientStats({
      seriesId: props.seriesId
    })
    ingredientStatsPublishedCount.value = res?.publishedSeriesCount ?? 0
    ingredientStatsDraftCount.value = res?.recentDraftSeriesCount ?? 0
    ingredientStatsOverused.value = Array.isArray(res?.overusedAlerts)
      ? res.overusedAlerts
      : []
    ingredientStatsCategories.value = (res?.byCategory ?? []).filter(
      (c) =>
        (Array.isArray(c.usedRanking) && c.usedRanking.length > 0) ||
        (Array.isArray(c.underusedCandidates) && c.underusedCandidates.length > 0)
    )
    ingredientStatsLoaded.value = true
  } catch {
    ingredientStatsOverused.value = []
    ingredientStatsCategories.value = []
  } finally {
    ingredientStatsLoading.value = false
  }
}
const expandedPeerGroups = reactive<Record<string, boolean>>({})

const taxonomyDialogVisible = ref(false)
const loadingTaxonomy = ref(false)
const taxonomyKinds = ref<TaxonomyKindView[]>([])
const taxonomyInitialNodeIds = ref<string[]>([])

const planOverviewVisible = ref(false)
const constraintDetailVisible = ref(false)
const constraintDetail = ref<{
  title: string
  targetText: string
  valueSourceGradeBadge?: GroundingBadgeSpec | null
  academicReadStatusBadge?: GroundingBadgeSpec | null
  quoteStatusBadge?: GroundingBadgeSpec | null
  establishmentBasis: string
  conclusionBasis: string
  sourceReference: string
  sourceQuote: string
  sourceQuoteZh: string
} | null>(null)

// 参考爱犬（可选）
const refDogInsight = ref<DogDesignInsight | null>(null)
const dogPickerVisible = ref(false)
const dogPickerId = ref<string | undefined>(undefined)
const dogOptions = ref<any[]>([])
const dogLoading = ref(false)
const savingDog = ref(false)

const activePlan = computed(() => insight.value?.activeNutritionPlan ?? null)

const effectiveCatalogMode = computed<'ROUTINE' | 'SPECIAL'>(() => {
  if (
    activePlan.value ||
    insight.value?.taxonomy?.hasHealthNeed ||
    (insight.value?.taxonomy?.links ?? []).some((link) => link.kindCode === 'HEALTH_NEED')
  ) {
    return 'SPECIAL'
  }
  return 'ROUTINE'
})

const currentStageEntry = computed<CatalogSeriesInsightStage | null>(() => {
  const curCode = insight.value?.currentStage?.lifeStage
  if (!curCode) return null
  return insight.value?.stages.find((stage) => stage.lifeStage === curCode) ?? null
})

const effectiveCurrentItemCount = computed(() => {
  if (typeof props.currentItemCount === 'number') return props.currentItemCount
  return currentStageEntry.value?.itemCount ?? 0
})

const isCurrentStageEmpty = computed(() => effectiveCurrentItemCount.value === 0)

const hasEmptySiblingStage = computed(() =>
  (insight.value?.stages ?? []).some(
    (stage) =>
      stage.lifeStage !== insight.value?.currentStage?.lifeStage && stage.itemCount === 0
  )
)

const readyStageCount = computed(() =>
  (insight.value?.stages ?? []).filter((stage) =>
    stage.status === 'PUBLISHED' ||
    stage.status === 'STAGED' ||
    stage.status === 'NEEDS_REPUBLISH'
  ).length
)

const recommendedStage = computed<CatalogSeriesInsightStage | null>(() => {
  const recCode = insight.value?.currentStage?.recommendedTemplateStage
  if (!recCode) return null
  return insight.value?.stages.find((stage) => stage.lifeStage === recCode) ?? null
})

const recommendedStageShortLabel = computed(() => {
  if (!recommendedStage.value) return ''
  return formatShortLifeStageLabel(
    recommendedStage.value.lifeStage,
    recommendedStage.value.label
  )
})

const peerNodesWithRecipes = computed(() =>
  (insight.value?.taxonomy?.peersByNode ?? []).filter((group) => group.peers.length > 0)
)

const currentFoodNames = computed(() => {
  const fromProps = extractCurrentFoodNames(props.currentItems)
  if (fromProps.length > 0) return fromProps
  return currentStageEntry.value?.topFoods ?? []
})

const peerOverlap = computed(() =>
  analyzePeerProteinOverlap(currentFoodNames.value, peerNodesWithRecipes.value)
)

const clashedSeriesIdSet = computed(() => new Set(peerOverlap.value.clashedSeriesIds))

const peerOverlapHeadline = computed(() => {
  const { clashes, totalUniquePeers, primaryFoodLabel } = peerOverlap.value
  if (clashes.length > 0) {
    const first = clashes[0]!
    return clashes.length === 1
      ? `⚠️ 与《${first.peerName}》主蛋白重复（${first.matchedProtein}）`
      : `⚠️ 与《${first.peerName}》等 ${clashes.length} 款主蛋白重复（${first.matchedProtein}）`
  }
  if (primaryFoodLabel) {
    return `✅ 主蛋白「${primaryFoodLabel}」与同分类 ${totalUniquePeers} 款不撞车`
  }
  const uniqueMap = new Map<string, CatalogSeriesShelfPeer>()
  for (const g of peerNodesWithRecipes.value) {
    for (const p of g.peers) uniqueMap.set(p.seriesId, p)
  }
  const pubCount = Array.from(uniqueMap.values()).filter((p) => p.status === 'PUBLIC').length
  const draftCount = uniqueMap.size - pubCount
  if (draftCount > 0 && pubCount > 0) {
    return `同分类 ${totalUniquePeers} 款食谱（在架 ${pubCount} · 草稿 ${draftCount}）`
  }
  if (draftCount > 0 && pubCount === 0) {
    return `同分类设计中 ${draftCount} 款草稿（防主蛋白撞车）`
  }
  return `同分类在架 ${totalUniquePeers} 款食谱（防主蛋白撞车）`
})

const missingRelease = computed(() =>
  countMissingReleaseItems(
    insight.value?.series,
    (insight.value?.taxonomy?.links?.length ?? 0) > 0
  )
)

const referenceDogTitle = computed(() => {
  if (!refDogInsight.value) return '参考爱犬（可选）'
  if (refDogDailyGrams.value) {
    return `参考爱犬 · ${refDogInsight.value.dog.name}（约 ${refDogDailyGrams.value} g/天）`
  }
  return `参考爱犬 · ${refDogInsight.value.dog.name}`
})

const refDogSummary = computed(() => {
  const dog = refDogInsight.value?.dog
  if (!dog) return ''
  const parts: string[] = []
  if (dog.breedName) parts.push(dog.breedName)
  if (dog.lifeStageLabel) parts.push(dog.lifeStageLabel)
  if (dog.currentWeightKg) parts.push(`${dog.currentWeightKg} kg`)
  return parts.join(' · ')
})

const refDogEnergyText = computed(() => {
  const kcal = refDogInsight.value?.dog?.targetFoodKcal
  return typeof kcal === 'number' && kcal > 0 ? `${Math.round(kcal)} kcal/天` : '未计算'
})

const refDogDailyGrams = computed(() => {
  const kcal = refDogInsight.value?.dog?.targetFoodKcal
  const density = props.energyDensityKcalPerKg
  if (!kcal || !density || density <= 0) return null
  return Math.round((kcal / density) * 1000)
})

function visiblePeersForGroup(group: {
  nodeId: string
  peers: CatalogSeriesShelfPeer[]
}): CatalogSeriesShelfPeer[] {
  if (expandedPeerGroups[group.nodeId]) return group.peers
  return group.peers.slice(0, DEFAULT_VISIBLE_PEERS)
}

function toggleGroupExpanded(nodeId: string) {
  expandedPeerGroups[nodeId] = !expandedPeerGroups[nodeId]
}

function stageDotClass(stage: CatalogSeriesInsightStage): string {
  if (stage.lifeStage === insight.value?.currentStage?.lifeStage) return 'is-current'
  if (stage.isCompliant === true || stage.status === 'PUBLISHED' || stage.status === 'STAGED') {
    return 'is-ok'
  }
  if (stage.itemCount > 0) return 'is-draft'
  return 'is-empty'
}

function compactStageStatusLabel(stage: CatalogSeriesInsightStage): string {
  if (stage.status === 'NEEDS_REPUBLISH') return '待重发'
  if (stage.status === 'STAGED') return '已入仓'
  return stage.statusLabel
}

function stageStatusTagType(status: string): 'success' | 'warning' | 'primary' | 'info' {
  if (status === 'PUBLISHED') return 'success'
  if (status === 'NEEDS_REPUBLISH') return 'warning'
  if (status === 'STAGED') return 'primary'
  return 'info'
}

function formatPlanConstraintRange(constraint: any): string {
  const range = formatPlanRange(
    constraint.min,
    constraint.max,
    constraint.unit,
    constraint.nutrientUnit
  )
  const unit = planUnitLabel(constraint.unit)
  return unit ? `${range} ${unit}` : range
}

function openNumericConstraintDetail(c: any) {
  const flag = findItemGroundingFlag(
    activePlan.value?.citationAudit as PlanCitationAudit | null | undefined,
    'constraint',
    c.key ?? ''
  )
  constraintDetail.value = {
    title: `${c.label || c.key} · 约束依据`,
    targetText: formatPlanConstraintRange(c),
    valueSourceGradeBadge: valueSourceGradeBadge(
      c.valueSourceGrade ?? flag?.valueSourceGrade
    ),
    academicReadStatusBadge: academicReadStatusBadge(
      flag?.academicReadStatus,
      c.sourceType
    ),
    quoteStatusBadge: quoteStatusBadge(flag?.quoteStatus),
    establishmentBasis: String(c.establishmentBasis ?? '').trim(),
    conclusionBasis: String(c.conclusionBasis ?? c.basis ?? '').trim(),
    sourceReference: String(c.sourceReference ?? c.source ?? '').trim(),
    sourceQuote: String(c.sourceQuote ?? '').trim(),
    sourceQuoteZh: String(c.sourceQuoteZh ?? '').trim()
  }
  constraintDetailVisible.value = true
}

function openNonNutrientConstraintDetail(n: any) {
  const flag = findItemGroundingFlag(
    activePlan.value?.citationAudit as PlanCitationAudit | null | undefined,
    'nonNutrient',
    n.key ?? ''
  )
  constraintDetail.value = {
    title: `${n.label || n.key} · 约束依据`,
    targetText: `${n.value ?? ''}${n.unit || ''}${n.note ? `（${n.note}）` : ''}`,
    valueSourceGradeBadge: valueSourceGradeBadge(
      n.valueSourceGrade ?? flag?.valueSourceGrade
    ),
    academicReadStatusBadge: academicReadStatusBadge(
      flag?.academicReadStatus,
      n.sourceType
    ),
    quoteStatusBadge: quoteStatusBadge(flag?.quoteStatus),
    establishmentBasis: String(n.establishmentBasis ?? '').trim(),
    conclusionBasis: String(n.conclusionBasis ?? n.note ?? '').trim(),
    sourceReference: String(n.sourceReference ?? '').trim(),
    sourceQuote: String(n.sourceQuote ?? '').trim(),
    sourceQuoteZh: String(n.sourceQuoteZh ?? '').trim()
  }
  constraintDetailVisible.value = true
}

function handleStageRowClick(stage: CatalogSeriesInsightStage) {
  if (stage.lifeStage === insight.value?.currentStage?.lifeStage) return
  emit('switch-stage', stage.lifeStage)
}

async function copyIngredientsFromStage(
  sourceStage: CatalogSeriesInsightStage,
  options?: { triggerAiAdjust?: boolean }
) {
  const targetStage = insight.value?.currentStage?.lifeStage
  if (!props.seriesId || !targetStage || copyingFromStage.value) return

  if (effectiveCurrentItemCount.value > 0) {
    try {
      await ElMessageBox.confirm(
        `当前阶段已有 ${effectiveCurrentItemCount.value} 种原料。从「${sourceStage.label}」复制将覆盖当前草稿原料，确定继续吗？`,
        '覆盖当前原料',
        {
          type: 'warning',
          confirmButtonText: '确认覆盖复制',
          cancelButtonText: '取消'
        }
      )
    } catch {
      return
    }
  }

  copyingFromStage.value = sourceStage.lifeStage
  try {
    await recipeDesignerApi.copySeriesStageIngredients(props.seriesId, targetStage, {
      sourceLifeStage: sourceStage.lifeStage
    })
    ElMessage.success(`已从「${sourceStage.label}」复制原料到当前阶段`)
    emit('copied-ingredients')
    await loadInsight()
  } catch {
    // 拦截器提示
  } finally {
    copyingFromStage.value = null
  }
}

async function loadRefDogInsight(dogId: string | null | undefined) {
  if (!dogId) {
    refDogInsight.value = null
    emit('allergens-changed', [])
    return
  }
  try {
    refDogInsight.value = await recipeDesignerApi.getDogDesignInsight(
      dogId,
      90,
      props.draftId
    )
    const facts = buildAllergyFacts({
      allergyDetail: refDogInsight.value?.dog?.allergyDetail,
      structuredAllergies: refDogInsight.value?.dog?.structuredAllergies,
      orderAllergies: refDogInsight.value?.customRecipeOrder?.allergies,
      orderAllergyText: refDogInsight.value?.customRecipeOrder?.allergyText,
    })
    const ruledOut = new Set(
      (refDogInsight.value?.dog?.allergyDetail ?? [])
        .filter((r) => String(r.certainty || '').toUpperCase() === 'RULED_OUT')
        .map((r) => String(r.allergen || '').trim().toLowerCase())
    )
    const keywords = facts.allergens
      .map((a) => a.text.trim())
      .filter((t) => t && !ruledOut.has(t.toLowerCase()))
    emit('allergens-changed', keywords)
  } catch {
    refDogInsight.value = null
    emit('allergens-changed', [])
  }
}

let insightRequestSeq = 0

async function loadInsight() {
  const reqSeq = ++insightRequestSeq
  if (!props.seriesId) {
    insight.value = null
    return
  }
  loading.value = true
  try {
    const res = await recipeDesignerApi.getCatalogSeriesInsight(props.seriesId, props.draftId)
    if (reqSeq !== insightRequestSeq) return
    insight.value = res
    void loadRefDogInsight(res.series.referenceDogId)
  } catch {
    if (reqSeq === insightRequestSeq) {
      insight.value = null
    }
  } finally {
    if (reqSeq === insightRequestSeq) {
      loading.value = false
    }
  }
}

async function openTaxonomyDialog() {
  if (!props.seriesId || loadingTaxonomy.value) return
  loadingTaxonomy.value = true
  try {
    const [treeRes, linksRes] = await Promise.all([
      recipeTaxonomyApi.getTree({ designMode: 'CATALOG' }),
      recipeTaxonomyApi.getSeriesLinks(props.seriesId).catch(() => null)
    ])
    taxonomyKinds.value = Array.isArray(treeRes?.kinds) ? treeRes.kinds : []
    const rawLinks = Array.isArray(linksRes)
      ? linksRes
      : Array.isArray((linksRes as { links?: unknown[] } | null)?.links)
        ? (linksRes as { links: Array<{ nodeId?: string }> }).links
        : (insight.value?.taxonomy?.links ?? [])
    taxonomyInitialNodeIds.value = rawLinks
      .map((item) => String((item as { nodeId?: string })?.nodeId ?? '').trim())
      .filter(Boolean)
    taxonomyDialogVisible.value = true
  } catch {
    // 拦截器提示
  } finally {
    loadingTaxonomy.value = false
  }
}

async function handleTaxonomySaved() {
  emit('taxonomy-updated')
  await loadInsight()
}

async function searchDogs(query: string) {
  dogLoading.value = true
  try {
    const res = await dogApi.list({ search: query || undefined, page: 1, pageSize: 20 })
    dogOptions.value = Array.isArray((res as any)?.data)
      ? (res as any).data
      : Array.isArray(res)
        ? (res as any)
        : []
  } catch {
    dogOptions.value = []
  } finally {
    dogLoading.value = false
  }
}

function dogLabel(dog: any): string {
  const breed = dog.breedName || dog.customBreedName || ''
  const weight = dog.currentWeightKg ? `${dog.currentWeightKg}kg` : ''
  return [dog.name || '未命名', breed, weight].filter(Boolean).join(' · ')
}

function openDogPicker() {
  dogPickerId.value = insight.value?.series.referenceDogId ?? undefined
  dogPickerVisible.value = true
  void searchDogs('')
}

async function saveReferenceDog() {
  if (!props.seriesId) return
  savingDog.value = true
  try {
    const nextId = dogPickerId.value || null
    await recipeDesignerApi.setReferenceDog(props.seriesId, nextId)
    dogPickerVisible.value = false
    emit('dog-changed', nextId)
    await loadInsight()
    ElMessage.success(nextId ? '已更新参考爱犬' : '已取消参考爱犬')
  } catch {
    // 拦截器提示
  } finally {
    savingDog.value = false
  }
}

watch(
  () => [props.seriesId, props.draftId] as const,
  () => {
    void loadInsight()
  },
  { immediate: true }
)

defineExpose({
  refresh: loadInsight,
  openTaxonomyDialog
})
</script>

<style scoped>
.catalog-insight-panel {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 10px 12px 20px;
  font-size: 12.5px;
  color: #303133;
}

.panel-loading {
  min-height: 160px;
}

.panel-section {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding-bottom: 10px;
  border-bottom: 1px solid #ebeef5;
}

.panel-section:last-child {
  border-bottom: none;
}

.positioning-card {
  background: #fafcff;
  border: 1px solid #e4ecf7;
  border-radius: 8px;
  padding: 10px;
}

.positioning-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}

.mode-badge-tag {
  font-weight: 600;
}

.positioning-edit-btn {
  padding: 0 2px;
  flex-shrink: 0;
}

.shelf-meta-block {
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.shelf-meta-label {
  font-size: 11.5px;
  color: #909399;
  flex-shrink: 0;
}

.taxonomy-empty-callout {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 7px 8px;
  border-radius: 6px;
  background: #fdf6ec;
  border: 1px solid #f3d19e;
  font-size: 12px;
  color: #606266;
}

.peer-clash-box {
  border-radius: 6px;
  border: 1px solid #e4e7ed;
  background: #f5f7fa;
  padding: 7px 8px;
}

.peer-clash-box.is-clear {
  background: #f0f9eb;
  border-color: #c2e7b0;
}

.peer-clash-box.is-clash {
  background: #fdf6ec;
  border-color: #f3d19e;
}

.peer-clash-summary {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 6px;
  cursor: pointer;
  user-select: none;
  font-size: 12px;
  line-height: 1.45;
}

.peer-clash-summary__text {
  font-weight: 500;
  color: #303133;
  flex: 1;
  min-width: 0;
}

.peer-clash-summary__actions {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}

.peer-compare-btn {
  padding: 0 2px;
  height: auto;
  font-size: 11.5px;
}

.peer-clash-summary__toggle {
  color: #409eff;
  font-size: 11.5px;
  font-weight: 500;
  flex-shrink: 0;
}

.active-plan-pin {
  background: #fdf6ec;
  border: 1px solid #f3d19e;
  border-radius: 8px;
  padding: 10px;
}

.working-targets-pin {
  background: #ecf5ff;
  border: 1px solid #b3d8ff;
  border-radius: 8px;
  padding: 10px;
}

.working-targets-hint {
  font-size: 11.5px;
  color: #409eff;
  line-height: 1.45;
}

.section-title {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  font-weight: 600;
  font-size: 13px;
  color: #303133;
}

.stages-header-meta {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}

.stages-progress-text {
  font-size: 11.5px;
  font-weight: 500;
  color: #606266;
}

.active-plan-actions {
  display: flex;
  align-items: center;
  gap: 4px;
}

.plan-overview-btn {
  padding: 0 4px;
}

.fact-value {
  line-height: 1.5;
  color: #303133;
}

.plan-chip-list {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.plan-chip-btn {
  padding: 0;
  border: none;
  background: transparent;
  cursor: pointer;
}

.plan-chip--clickable {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.plan-chip__info {
  opacity: 0.75;
}

.plan-nonnutrient-list {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.plan-nonnutrient-item {
  font-size: 12px;
  line-height: 1.45;
  padding: 4px 6px;
  border-radius: 4px;
  background: rgba(255, 255, 255, 0.7);
}

.plan-nonnutrient-item--clickable {
  cursor: pointer;
}

.plan-nonnutrient-item--clickable:hover {
  background: #fff;
}

.plan-nonnutrient-label {
  font-weight: 600;
}

.plan-nonnutrient-note {
  color: #606266;
}

.plan-nonnutrient-detail-cue {
  margin-left: 6px;
  color: #409eff;
  font-size: 11px;
}

.template-hint-box {
  padding: 7px 9px;
  border-radius: 6px;
  background: #f4f8ff;
  border: 1px solid #d9ecff;
  color: #3b5998;
  font-size: 12px;
  line-height: 1.5;
}

.stage-filled-note {
  padding: 6px 8px;
  border-radius: 6px;
  background: #f5f7fa;
  color: #606266;
  font-size: 11.5px;
  line-height: 1.45;
}

.template-recommend-card {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 9px 10px;
  border-radius: 8px;
  background: #f0f9eb;
  border: 1px solid #c2e7b0;
}

.template-recommend-card__head {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.template-recommend-card__badge {
  font-size: 11px;
  font-weight: 600;
  color: #fff;
  background: #67c23a;
  padding: 1px 6px;
  border-radius: 4px;
}

.template-recommend-card__name {
  font-weight: 600;
  color: #303133;
}

.template-recommend-card__meta {
  font-size: 11.5px;
  color: #606266;
}

.template-recommend-card__foods {
  font-size: 12px;
  color: #606266;
}

.template-recommend-card__actions {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.template-recommend-card__btn {
  width: 100%;
  margin-left: 0 !important;
}

.template-missing-tip {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 4px;
  padding: 7px 9px;
  border-radius: 6px;
  background: #fafafa;
  border: 1px dashed #dcdfe6;
  color: #606266;
  font-size: 12px;
  line-height: 1.45;
}

.stage-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.stage-row {
  display: flex;
  align-items: center;
  padding: 7px 8px;
  border-radius: 6px;
  border: 1px solid #ebeef5;
  background: #fff;
  transition: border-color 0.15s, background-color 0.15s;
}

.stage-row:hover {
  border-color: #c6e2ff;
}

.stage-row.is-current {
  border-color: #409eff;
  background: #ecf5ff;
}

.stage-row.is-recommended:not(.is-current) {
  border-color: #b3e19d;
  background: #f7fcf4;
}

.stage-row__main {
  flex: 1;
  min-width: 0;
  cursor: pointer;
}

.stage-row__top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}

.stage-row__label {
  font-weight: 600;
  font-size: 12.5px;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  min-width: 0;
  flex: 1;
}

.stage-row__name {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.stage-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  flex-shrink: 0;
  background: #dcdfe6;
}

.stage-dot.is-current {
  background: #409eff;
}

.stage-dot.is-ok {
  background: #67c23a;
}

.stage-dot.is-draft {
  background: #e6a23c;
}

.stage-current-pill,
.stage-template-pill {
  font-size: 10.5px;
  font-weight: 500;
  padding: 0 4px;
  border-radius: 3px;
  flex-shrink: 0;
}

.stage-current-pill {
  background: #409eff;
  color: #fff;
}

.stage-template-pill {
  background: #e1f3d8;
  color: #529b2e;
}

.stage-row__badges {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex-shrink: 0;
}

.stage-signal {
  font-size: 11px;
  font-weight: 500;
  white-space: nowrap;
}

.stage-signal--ok {
  color: #67c23a;
}

.stage-signal--warn {
  color: #e6a23c;
}

.stage-signal--plan {
  color: #b88230;
  background: #fdf6ec;
  padding: 0 4px;
  border-radius: 3px;
}

.stage-status-tag {
  flex-shrink: 0;
}

.stage-row__sub {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  margin-top: 3px;
  padding-left: 12px;
}

.stage-row__foods {
  font-size: 11.5px;
  color: #606266;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  min-width: 0;
  flex: 1;
}

.stage-row__foods.is-empty {
  color: #a8abb2;
}

.stage-copy-btn {
  padding: 0 2px;
  height: auto;
  flex-shrink: 0;
}

.series-release-entry {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  width: 100%;
  padding: 8px 10px;
  border-radius: 6px;
  border: 1px solid #dcdfe6;
  background: #fafbfc;
  cursor: pointer;
  font-size: 12px;
  transition: border-color 0.15s, background-color 0.15s;
}

.series-release-entry:hover {
  border-color: #409eff;
  background: #f4f8ff;
}

.series-release-entry__label {
  font-weight: 600;
  color: #303133;
}

.series-release-entry__status {
  font-weight: 500;
  white-space: nowrap;
}

.series-release-entry__status.is-missing {
  color: #409eff;
}

.series-release-entry__status.is-ready {
  color: #67c23a;
}

.tag-wrap {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
}

.empty-inline,
.empty-tip-inline {
  font-size: 12px;
  color: #909399;
}

.peers-block {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin-top: 8px;
  padding-top: 8px;
  border-top: 1px solid rgba(0, 0, 0, 0.06);
}

.peer-group {
  display: flex;
  flex-direction: column;
  gap: 5px;
  padding: 7px 8px;
  border-radius: 6px;
  background: #fff;
  border: 1px solid #ebeef5;
}

.peer-group__head {
  display: flex;
  justify-content: space-between;
  font-size: 12px;
  font-weight: 600;
  color: #303133;
}

.peer-group__count {
  font-weight: 400;
  color: #909399;
}

.peer-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.peer-row {
  padding-top: 5px;
  border-top: 1px dashed #e4e7ed;
}

.peer-row:first-child {
  padding-top: 0;
  border-top: none;
}

.peer-row.is-clashed {
  background: #fffaf0;
  border-radius: 4px;
  padding: 4px 5px;
}

.peer-row__name {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  font-weight: 500;
  color: #303133;
}

.peer-status-tag {
  transform: scale(0.9);
}

.peer-row__ingredients {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  margin-top: 3px;
}

.peer-chip {
  font-size: 11px;
  padding: 1px 6px;
  border-radius: 4px;
  background: #f0f2f5;
  color: #606266;
}

.peer-chip--protein {
  background: #fef0f0;
  color: #c45656;
}

.peer-chip--protein.is-clashed {
  background: #fde2e2;
  color: #d93025;
  font-weight: 600;
}

.peer-chip--carb {
  background: #fdf6ec;
  color: #b88230;
}

.peer-more-btn {
  align-self: center;
  padding: 2px 6px;
  height: auto;
}

.ref-dog-box {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.ref-dog-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.ref-dog-name {
  font-weight: 600;
}

.ref-dog-meta {
  font-size: 12px;
  color: #606266;
}

.ref-dog-energy {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 12px;
  color: #303133;
}

.ref-dog-grams {
  font-weight: 600;
  color: #409eff;
}

.ref-dog-empty {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 8px;
  font-size: 12px;
  color: #909399;
}

.empty-tip {
  text-align: center;
  padding: 24px 12px;
  color: #909399;
}

.form-tip {
  margin-top: 8px;
  font-size: 12px;
  color: #909399;
  line-height: 1.5;
}

.plan-overview-body,
.constraint-detail-body {
  display: flex;
  flex-direction: column;
  gap: 12px;
  font-size: 13px;
  line-height: 1.6;
}

.plan-overview-origin {
  padding: 6px 10px;
  border-radius: 6px;
  background: #f4f8ff;
  color: #409eff;
  font-size: 12px;
}

.plan-overview-section__title,
.constraint-detail-section__title {
  font-weight: 600;
  color: #303133;
  margin-bottom: 4px;
}

.plan-overview-section__text--pre {
  white-space: pre-wrap;
}

.constraint-detail-row {
  display: flex;
  gap: 8px;
  padding: 8px 10px;
  background: #f5f7fa;
  border-radius: 6px;
}

.constraint-detail-label {
  color: #909399;
}

.constraint-detail-value {
  font-weight: 600;
}

.constraint-detail-source {
  font-size: 12px;
  color: #409eff;
  margin-bottom: 6px;
}

.constraint-detail-quote {
  padding: 8px 10px;
  border-left: 3px solid #dcdfe6;
  background: #fafafa;
  margin-bottom: 6px;
  font-size: 12px;
}

.constraint-detail-quote__label {
  font-weight: 600;
  color: #606266;
  margin-bottom: 2px;
}

.ingredient-stats-box {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.ingredient-stats-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 12px;
  color: #909399;
}

.ingredient-stats-cat {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.ingredient-stats-cat__name {
  font-size: 12px;
  font-weight: 600;
  color: #606266;
}

.ingredient-stats-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}
.ingredient-stats-cold {
  margin-top: 4px;
  font-size: 11px;
  color: #909399;
  line-height: 1.4;
}

.ingredient-stats-empty {
  font-size: 12px;
  color: #909399;
  text-align: center;
  padding: 6px 0;
}
</style>
