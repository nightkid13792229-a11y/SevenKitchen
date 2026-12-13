<template>
  <DefinePlanTables>
    <div class="agent-plan__section-title">
      数值约束（{{ session?.plan?.constraints.length ?? 0 }} 条）
    </div>
    <table
      v-if="session?.plan?.constraints.length"
      class="agent-plan__table"
    >
      <thead>
        <tr>
          <th>约束</th>
          <th>范围</th>
          <th>单位</th>
          <th>依据</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="item in session.plan.constraints" :key="item.key">
          <td>
            <div>{{ item.label }}</div>
            <el-tag
              v-if="item.safetyWarning"
              size="small"
              type="warning"
              effect="light"
              class="agent-constraint-warning-tag"
              data-testid="constraint-safety-warning"
            >
              {{ item.safetyWarning }}
            </el-tag>
          </td>
          <td>
            {{
              formatPlanRange(
                item.min,
                item.max,
                item.unit,
                item.nutrientUnit,
              )
            }}
          </td>
          <td :title="planUnitHint(item.unit) || undefined">
            {{ planUnitLabel(item.unit) }}
          </td>
          <td>
            <button
              type="button"
              class="agent-basis-link-btn"
              data-testid="plan-constraint-basis-btn"
              @click="openConstraintBasisDetail(item)"
            >
              <el-tag
                v-if="resolveSourceTypeLabel(item)"
                size="small"
                :type="sourceTypeTagType(item.sourceType)"
                effect="plain"
                class="agent-source-tag"
              >
                {{ resolveSourceTypeLabel(item) }}
              </el-tag>
              <span>{{
                item.source || item.sourceReference || "查看依据"
              }}{{ item.basis ? ` · ${item.basis}` : "" }} ⓘ</span>
            </button>
            <div
              v-if="constraintGroundingBadges(item).length"
              class="agent-grounding-badges"
            >
              <el-tag
                v-for="badge in constraintGroundingBadges(item)"
                :key="badge.key"
                size="small"
                :type="badge.tagType"
                effect="light"
                :data-testid="badge.testId"
                class="agent-grounding-badge"
              >
                {{ badge.label }}
              </el-tag>
            </div>
          </td>
        </tr>
      </tbody>
    </table>
    <div v-else class="agent-plan__table-note">
      没有需要加严的数值约束；通用营养项以营养评估为准。
    </div>
    <template v-if="visiblePlanNonNutrient.length">
      <div class="agent-plan__section-title">
        非数值约束（{{ visiblePlanNonNutrient.length }} 条）
      </div>
      <table class="agent-plan__table">
        <thead>
          <tr>
            <th>项目</th>
            <th>要求</th>
            <th>依据</th>
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="item in visiblePlanNonNutrient"
            :key="item.key"
          >
            <td>{{ item.label }}</td>
            <td>{{ item.value }}{{ item.unit || "" }}</td>
            <td>
              <button
                type="button"
                class="agent-basis-link-btn"
                data-testid="plan-non-nutrient-basis-btn"
                @click="openNonNutrientBasisDetail(item)"
              >
                <el-tag
                  v-if="resolveSourceTypeLabel(item)"
                  size="small"
                  :type="sourceTypeTagType(item.sourceType)"
                  effect="plain"
                  class="agent-source-tag"
                >
                  {{ resolveSourceTypeLabel(item) }}
                </el-tag>
                <span>{{
                  item.note || item.sourceReference || "查看依据"
                }} ⓘ</span>
              </button>
              <div
                v-if="nonNutrientGroundingBadges(item).length"
                class="agent-grounding-badges"
              >
                <el-tag
                  v-for="badge in nonNutrientGroundingBadges(item)"
                  :key="badge.key"
                  size="small"
                  :type="badge.tagType"
                  effect="light"
                  :data-testid="badge.testId"
                  class="agent-grounding-badge"
                >
                  {{ badge.label }}
                </el-tag>
              </div>
            </td>
          </tr>
        </tbody>
      </table>
    </template>
  </DefinePlanTables>

  <DefineAgentHeader>
    <div class="agent-header">
      <span v-if="!hideDockedTitle" class="agent-header__title">AI 食谱设计</span>
      <el-tag v-if="session" size="small" :type="statusType" effect="plain">
        {{ statusLabel }}
      </el-tag>
      <el-tag v-if="session" size="small" effect="plain">
        {{ phaseLabel }}
      </el-tag>
      <el-tag
        v-if="designStageLabel"
        size="small"
        :type="designStage === 'SUPPLEMENT' ? 'success' : 'warning'"
        effect="light"
      >
        {{ designStageLabel }}
      </el-tag>
      <el-button
        v-if="canRevert && session && !running"
        size="small"
        text
        :loading="reverting"
        @click="revertRun"
        >撤销本次 AI 运行</el-button
      >
      <el-button
        v-if="docked && showMergeTabAction"
        size="small"
        text
        class="agent-header__merge"
        data-testid="agent-merge-tabs-btn"
        @click="emit('toggle-layout')"
        >合并页签</el-button
      >
      <el-button
        v-if="docked && !hideDockedTitle"
        size="small"
        text
        class="agent-header__close"
        @click="visible = false"
        >收起</el-button
      >
    </div>
  </DefineAgentHeader>

  <DefineAgentBody>
    <div class="agent-body">
      <div
        v-if="showHistoryReuseBanner"
        class="agent-inherit agent-inherit--history"
        data-agent-history-inherit
      >
        <div class="agent-inherit__text">
          老客复购：上一单（{{ lastConfirmedOrderPlan?.sourceOrderNo }}《{{
            lastConfirmedOrderPlan?.recipeName
          }}》）已有已确认方案。
          <span v-if="lastConfirmedOrderPlan?.hasSubstantialChange" class="agent-inherit__diff">
            最新档案变化：{{ lastConfirmedOrderPlan?.changes.join("、") }}
          </span>
          <span v-else>
            最新档案无实质变化，可直接沿用。
            <span v-if="lastConfirmedOrderPlan?.reviewNote" class="agent-inherit__review-note">
              （{{ lastConfirmedOrderPlan.reviewNote }}）
            </span>
          </span>
        </div>
        <el-button
          size="small"
          type="primary"
          plain
          :loading="inheritingHistory"
          :disabled="running || deciding"
          @click="reuseHistoryPlan"
          >沿用上次方案</el-button
        >
      </div>
      <div
        v-if="showSeriesReuseBanner"
        class="agent-inherit agent-inherit--series"
        data-agent-series-inherit
      >
        <div class="agent-inherit__text">
          <template v-if="inheritableSeriesPlan?.requiresReconfirmation">
            跨生命阶段参考方案：同系列「{{ inheritableSeriesPlan?.lifeStageLabel }}」方案含特殊加严约束（数值约束 {{ inheritableSeriesPlan?.constraintCount }} 条、非数值约束
            {{ inheritableSeriesPlan?.nonNutrientCount }} 条），不可直接进入配比；需先载入并核查安全界限。
          </template>
          <template v-else>
            同系列{{ inheritableSeriesPlan?.isRecommendedTemplate ? "推荐样板" : "已有阶段" }}「{{
              inheritableSeriesPlan?.lifeStageLabel
            }}」已确认营养方案（数值约束 {{ inheritableSeriesPlan?.constraintCount }} 条、非数值约束
            {{ inheritableSeriesPlan?.nonNutrientCount }} 条），可直接沿用定位并进入配比。
          </template>
        </div>
        <el-button
          size="small"
          type="primary"
          plain
          :loading="inheritingSeries"
          :disabled="running || deciding"
          @click="reuseSeriesPlan"
        >
          <template v-if="inheritableSeriesPlan?.requiresReconfirmation">载入参考并核查</template>
          <template v-else>沿用「{{ inheritableSeriesPlan?.lifeStageLabel }}」方案</template>
        </el-button>
      </div>
      <div
        v-if="showInheritBanner"
        class="agent-inherit"
        data-agent-inherit
      >
        <div class="agent-inherit__text">
          <template v-if="inheritPlanAction === 'sync'">
            本单《{{ inheritablePlan?.name }}》的方案已更新（数值约束
            {{ inheritablePlan?.constraintCount }} 条、非数值约束
            {{ inheritablePlan?.nonNutrientCount }} 条）。可再点一次，把这一份同步成最新。
          </template>
          <template v-else>
            本单《{{ inheritablePlan?.name }}》已有一版营养方案（数值约束
            {{ inheritablePlan?.constraintCount }} 条、非数值约束
            {{ inheritablePlan?.nonNutrientCount }} 条）。这一份可直接沿用，不用重新生成。
          </template>
        </div>
        <el-button
          size="small"
          type="primary"
          plain
          :loading="inheriting"
          :disabled="running || deciding"
          @click="inheritPlanConstraints"
          >{{
            inheritPlanAction === "sync" ? "同步最新约束" : "沿用这两组约束"
          }}</el-button
        >
      </div>
      <el-alert
        v-if="isCatalogMode && crossFamilyPlanNotice"
        class="agent-cross-family-alert"
        data-testid="cross-family-notice"
        type="warning"
        :closable="false"
        show-icon
        :title="`跨生命阶段安全门禁：同系列「${crossFamilyPlanNotice.sourceStageLabel}」含特殊加严约束（${crossFamilyPlanNotice.constraintCount} 条）`"
      >
        <template #default>
          <div>{{ crossFamilyPlanNotice.message }}</div>
          <div v-if="crossFamilyPlanNotice.summary" class="agent-cross-family-summary">
            来源定位：{{ crossFamilyPlanNotice.summary }}
          </div>
        </template>
      </el-alert>
      <div
        v-if="isCatalogMode && compactContext"
        class="agent-compact-context"
        data-testid="agent-compact-context-bar"
      >
        <div class="agent-compact-context__main">
          <span
            class="agent-compact-context__mode"
            :class="catalogMode === 'SPECIAL' ? 'is-special' : 'is-routine'"
          >
            {{ catalogMode === "SPECIAL" ? "特殊需求" : "常规通用" }}
          </span>
          <span class="agent-compact-context__sep">·</span>
          <span class="agent-compact-context__tax">
            {{ effectiveTaxonomyLinks.length > 0 ? catalogQuickStartLabel : "未归类" }}
          </span>
          <el-tag
            v-if="compactActiveConstraintCount > 0"
            size="small"
            :type="session?.planConfirmedAt ? 'warning' : 'primary'"
            effect="light"
            class="agent-compact-context__count"
          >
            {{ compactActiveConstraintCount }} 条目标生效中
          </el-tag>
        </div>
        <div class="agent-compact-context__actions">
          <el-button
            v-if="effectiveTaxonomyLinks.length === 0"
            size="small"
            text
            type="primary"
            @click="emit('open-taxonomy')"
          >设分类</el-button>
          <el-button
            v-if="showPositioningLink"
            size="small"
            text
            type="primary"
            data-testid="agent-open-positioning-btn"
            @click="emit('open-positioning')"
          >定位详情</el-button>
        </div>
      </div>
      <div
        v-if="isCatalogMode && !compactContext && workingTargets.length > 0"
        class="agent-working-targets"
        data-testid="drawer-working-targets"
      >
        <div class="agent-working-targets__title">
          🎯 本次内部调整目标（仅内部配比，不写入 C 端报告）
        </div>
        <div class="agent-working-targets__chips">
          <button
            v-for="target in workingTargets"
            :key="`${target.key}-${target.label}`"
            type="button"
            class="agent-basis-chip-btn"
            @click="openConstraintBasisDetail(target)"
          >
            <el-tag size="small" type="primary" effect="light">
              {{ target.label }} {{ formatPlanConstraintBadge(target) }} ⓘ
            </el-tag>
          </button>
        </div>
      </div>
      <template v-if="!(isCatalogMode && compactContext)">
        <div
          v-if="session?.plan && session?.planConfirmedAt"
          class="agent-confirmed-plan"
          data-agent-confirmed-plan
        >
        <div class="agent-confirmed-plan__bar">
          <div class="agent-confirmed-plan__title">
            <span>📌 已确认方案（数值 {{ session.plan.constraints.length }} 条 · 非数值 {{ visiblePlanNonNutrient.length }} 条）</span>
            <span
              v-if="session.plan.inheritedFrom"
              class="agent-confirmed-plan__origin"
            >
              沿用自《{{ session.plan.inheritedFrom.name }}》
            </span>
          </div>
          <div class="agent-confirmed-plan__actions">
            <el-button
              size="small"
              text
              type="primary"
              data-testid="locate-confirmed-plan-btn"
              @click="jumpToConfirmedPlanCard"
            >定位到对话</el-button>
            <el-button
              size="small"
              text
              type="primary"
              @click="confirmedPlanExpanded = !confirmedPlanExpanded"
            >{{ confirmedPlanExpanded ? "收起详情" : "查看方案详情" }}</el-button>
          </div>
        </div>
        <div
          v-if="confirmedPlanExpanded"
          class="agent-confirmed-plan__body"
        >
          <div v-if="planSummary" class="agent-plan__summary">{{ planSummary }}</div>
          <ReusePlanTables />
          <div v-if="planRationale" class="agent-plan__rationale">
            <div class="agent-plan__rationale-title">理由与建议</div>
            <div class="agent-plan__rationale-text">{{ planRationale }}</div>
          </div>
        </div>
      </div>
      </template>
      <div
        v-if="pendingPlanRevision"
        class="agent-plan-revision-card"
        data-agent-plan-revision
      >
        <div class="agent-plan-revision-card__title">
          ⚠️ 营养方案修订待确认（尚未覆盖当前生效方案）
        </div>
        <div
          v-if="pendingPlanRevisionDiff.summaryChanged"
          class="agent-plan-revision-card__diff-row"
        >
          <span class="diff-label">方案定位：</span>
          <span class="diff-old">{{ session?.plan?.summary || "—" }}</span>
          <span class="diff-arrow">→</span>
          <span class="diff-new">{{ pendingPlanRevision.summary }}</span>
        </div>
        <div
          v-if="pendingPlanRevisionDiff.changes.length"
          class="agent-plan-revision-card__list"
        >
          <div
            v-for="(chg, idx) in pendingPlanRevisionDiff.changes"
            :key="idx"
            class="agent-plan-revision-card__diff-row"
          >
            <el-tag
              size="small"
              :type="chg.action === 'ADDED' ? 'success' : chg.action === 'REMOVED' ? 'danger' : 'warning'"
              effect="plain"
            >
              {{ chg.action === "ADDED" ? "新增" : chg.action === "REMOVED" ? "删除" : "修改" }}
            </el-tag>
            <span class="diff-label">{{ chg.label }}：</span>
            <span v-if="chg.before" class="diff-old">{{ chg.before }}</span>
            <span v-if="chg.before && chg.after" class="diff-arrow">→</span>
            <span v-if="chg.after" class="diff-new">{{ chg.after }}</span>
            <span
              v-if="chg.badges?.length"
              class="agent-grounding-badges agent-plan-revision-card__badges"
              data-testid="pending-revision-grounding-badges"
            >
              <el-tag
                v-for="badge in chg.badges"
                :key="badge.key"
                size="small"
                :type="badge.tagType"
                effect="light"
                :data-testid="`pending-revision-${badge.testId}`"
                class="agent-grounding-badge"
              >
                {{ badge.label }}
              </el-tag>
            </span>
          </div>
        </div>
        <div v-else class="agent-plan-revision-card__hint">
          数值与非数值约束条款未变化，仅更新了方案说明或依据。
        </div>
        <div
          v-if="!pendingPlanRevisionDiff.changes.length && pendingPlanRevisionDiff.fallbackItems.length"
          class="agent-plan-revision-card__list"
        >
          <div
            v-for="(item, idx) in pendingPlanRevisionDiff.fallbackItems"
            :key="`fallback-${idx}`"
            class="agent-plan-revision-card__diff-row"
          >
            <span class="diff-label">{{ item.label }}：</span>
            <span
              class="agent-grounding-badges agent-plan-revision-card__badges"
              data-testid="pending-revision-grounding-badges"
            >
              <el-tag
                v-for="badge in item.badges"
                :key="badge.key"
                size="small"
                :type="badge.tagType"
                effect="light"
                :data-testid="`pending-revision-${badge.testId}`"
                class="agent-grounding-badge"
              >
                {{ badge.label }}
              </el-tag>
            </span>
          </div>
        </div>
        <div
          v-if="pendingRevisionAdvisoryNotes.length"
          class="agent-advisory-card agent-plan-revision-card__advisory"
          data-testid="pending-revision-advisory-review-card"
        >
          <div class="agent-advisory-card__head">
            <span class="agent-advisory-card__title">AI 复核提醒（待确认修订）</span>
            <span class="agent-advisory-card__sub">仅供参考，不阻断确认</span>
          </div>
          <ul class="agent-advisory-card__list">
            <li
              v-for="(note, idx) in pendingRevisionAdvisoryNotes"
              :key="`pending-${note.targetKey || 'note'}-${idx}`"
              class="agent-advisory-card__item"
              :data-severity="note.severity"
            >
              <el-tag
                size="small"
                :type="note.severity === 'WARN' ? 'warning' : 'info'"
                effect="light"
                class="agent-advisory-card__tag"
              >
                {{ note.severity === "WARN" ? "关注" : "参考" }}
              </el-tag>
              <span class="agent-advisory-card__msg">{{ note.message }}</span>
            </li>
          </ul>
        </div>
        <div class="agent-plan-revision-card__actions">
          <el-button
            size="small"
            type="primary"
            :loading="decidingRevision"
            :disabled="running"
            @click="confirmPlanRevision"
            >确认覆盖更新</el-button
          >
          <el-button
            size="small"
            :loading="decidingRevision"
            :disabled="running"
            @click="cancelPlanRevision"
            >取消，保留原方案</el-button
          >
        </div>
      </div>
      <div
        ref="scrollRef"
        class="agent-messages"
        v-loading="loading"
        @scroll="handleScroll"
      >
        <div
          v-if="!loading && timeline.length === 0 && toolMessages.length === 0 && isCatalogMode"
          class="agent-catalog-empty"
        >
          <template v-if="(props.currentItemCount ?? 0) > 0">
            <div class="agent-catalog-empty__title">在现有配方基础上继续微调</div>
            <div class="agent-catalog-empty__desc">
              当前草稿已有 {{ props.currentItemCount }} 项原料，可直接输入微调指令（如控脂、减磷、平衡钙磷或补齐补剂），调整目标仅作内部配比对照，绝不写入 C 端报告。
            </div>
          </template>
          <template v-else-if="effectiveTaxonomyLinks.length === 0">
            <div class="agent-catalog-empty__title">让 AI 分析产品线空白，或手动配置定位</div>
            <div class="agent-catalog-empty__desc">
              当前系列暂未设置需求分类。你可以直接让 AI 扫描全产品线 4 维度覆盖空白、避开主蛋白×定位撞车并代挂分类，也可手动挑选定位。
            </div>
            <div class="agent-catalog-empty__actions">
              <el-button
                type="primary"
                size="small"
                :loading="sending || running"
                :disabled="sending || running"
                data-testid="catalog-ai-gap-btn"
                @click="startCatalogGapAnalysis"
              >
                ✦ 让 AI 分析产品线空白并推荐定位
              </el-button>
              <el-button
                size="small"
                plain
                data-testid="agent-open-taxonomy-btn"
                @click="emit('open-taxonomy')"
              >
                手动设置分类
              </el-button>
            </div>
          </template>
          <template v-else>
            <div class="agent-catalog-empty__title">按货架定位一键启动研发</div>
            <div class="agent-catalog-empty__tags">
              <el-tag
                v-for="link in effectiveTaxonomyLinks"
                :key="`${link.kindId}-${link.nodeId}`"
                size="small"
                effect="plain"
                type="primary"
              >
                {{ link.nodePath }}
              </el-tag>
            </div>
            <div class="agent-catalog-empty__desc">
              {{
                catalogMode === "SPECIAL"
                  ? "先核对主蛋白与健康定位无冲突，再检索知识库与学术文献提出营养方案待确认，确认后一口气配齐食材与补剂。"
                  : "先核对主蛋白与定位无冲突，确认后按 FEDIAF 通用标准直接一口气配齐食材与补剂，并在对话讲透选材思路。"
              }}
            </div>
            <el-button
              type="primary"
              size="small"
              :loading="sending || running"
              :disabled="sending || running"
              data-testid="catalog-quick-start-btn"
              @click="startCatalogQuickDesign"
            >
              {{
                catalogMode === "SPECIAL"
                  ? "✦ 体检定位并制定营养方案"
                  : "✦ 体检定位并按 FEDIAF 标准开配"
              }}
            </el-button>
          </template>
        </div>
        <el-empty
          v-else-if="!loading && timeline.length === 0 && toolMessages.length === 0"
          :image-size="64"
          description="告诉它这份食谱是做什么的，它自己取数、自己评估。"
        />

        <template v-for="item in timeline" :key="item.key">
          <div
            v-if="
              item.kind === 'message' &&
              !(
                pendingAsk &&
                pendingAsk.assistantMessageId === item.message.id
              )
            "
            class="agent-row"
            :class="`agent-row--${item.message.role.toLowerCase()}`"
            :data-message-id="item.message.id"
          >
            <span class="agent-who">{{
              item.message.role === "USER" ? "我" : "AI"
            }}</span>
            <div
              v-if="item.message.role === 'ASSISTANT'"
              class="agent-bubble agent-bubble--markdown"
              v-html="renderAgentMarkdown(formatMessageContent(item.message.content))"
            ></div>
            <div v-else class="agent-bubble">
              {{ formatMessageContent(item.message.content) }}
            </div>
          </div>

          <div
            v-else-if="item.kind === 'plan' && session?.plan"
            class="agent-plan"
            :class="{ 'agent-plan--confirmed': Boolean(session.planConfirmedAt) }"
            data-agent-card="plan"
          >
            <div class="agent-plan__head-row">
              <div class="agent-plan__title">
                营养方案{{ session.planConfirmedAt ? "（已确认）" : "（待确认）" }}
              </div>
              <el-button
                v-if="session.planConfirmedAt"
                size="small"
                text
                type="primary"
                data-testid="toggle-confirmed-plan-btn"
                @click="toggleTimelinePlanExpanded"
              >
                {{ timelinePlanExpanded ? "收起详情" : "展开详情" }}
              </el-button>
            </div>
            <div
              v-if="session?.plan?.inheritedFrom"
              class="agent-plan__inherit"
              data-agent-plan-inherit
            >
              两组约束沿用自《{{ session?.plan?.inheritedFrom?.name }}》，{{
                formatInheritedConfirmedAt(
                  session?.plan?.inheritedFrom?.confirmedAt ?? "",
                )
              }} 取用
            </div>
            <div class="agent-plan__summary">{{ planSummary }}</div>
            <div
              v-if="session.planConfirmedAt && !timelinePlanExpanded"
              class="agent-plan__collapsed-chips"
            >
              <button
                v-for="c in session.plan.constraints"
                :key="c.key"
                type="button"
                class="agent-basis-chip-btn"
                @click="openConstraintBasisDetail(c)"
              >
                <el-tag size="small" type="warning" effect="light">
                  {{ c.label }} {{ formatPlanConstraintBadge(c) }}
                </el-tag>
              </button>
              <el-tag
                v-if="visiblePlanNonNutrient.length"
                size="small"
                type="info"
                effect="plain"
              >
                非数值项 {{ visiblePlanNonNutrient.length }} 条
              </el-tag>
            </div>
            <template v-if="!session.planConfirmedAt || timelinePlanExpanded">
            <ReusePlanTables />
            <div v-if="planRationale" class="agent-plan__rationale">
              <div class="agent-plan__rationale-title">理由与建议</div>
              <div
                ref="rationaleRef"
                class="agent-plan__rationale-text"
                :class="{ 'is-collapsed': rationaleCollapsed }"
              >
                {{ planRationale }}
              </div>
              <el-button
                v-if="rationaleOverflow"
                size="small"
                text
                type="primary"
                @click="rationaleExpanded = !rationaleExpanded"
                >{{ rationaleExpanded ? "收起" : "展开全文" }}</el-button
              >
            </div>
            </template>
            <div
              v-if="advisoryReviewNotes.length && (!session.planConfirmedAt || timelinePlanExpanded)"
              class="agent-advisory-card"
              data-testid="plan-advisory-review-card"
            >
              <div class="agent-advisory-card__head">
                <span class="agent-advisory-card__title">AI 复核提醒</span>
                <span class="agent-advisory-card__sub">仅供参考，不阻断确认</span>
              </div>
              <ul class="agent-advisory-card__list">
                <li
                  v-for="(note, idx) in advisoryReviewNotes"
                  :key="`${note.targetKey || 'note'}-${idx}`"
                  class="agent-advisory-card__item"
                  :data-severity="note.severity"
                >
                  <el-tag
                    size="small"
                    :type="note.severity === 'WARN' ? 'warning' : 'info'"
                    effect="light"
                    class="agent-advisory-card__tag"
                  >
                    {{ note.severity === "WARN" ? "关注" : "参考" }}
                  </el-tag>
                  <span class="agent-advisory-card__msg">{{ note.message }}</span>
                </li>
              </ul>
            </div>
            <div
              v-if="!session.planConfirmedAt"
              class="agent-plan__actions"
            >
              <div
                v-if="planConfirmBlockedReason"
                class="agent-plan__pending-block"
                data-agent-plan-pending-block
              >
                <div class="agent-plan__pending-block-text">
                  {{ planConfirmBlockedReason }}
                </div>
                <el-button
                  v-if="!pendingAsk && planPendingQuestions.length > 0"
                  size="small"
                  type="warning"
                  plain
                  :disabled="running || sending"
                  @click="convertPlanPendingToAsk"
                  >整理成选择题确认</el-button
                >
              </div>
              <el-button
                v-else
                size="small"
                type="primary"
                :loading="deciding"
                :disabled="running || inheriting"
                @click="approvePlan"
                >{{
                  session.phase === "PLAN"
                    ? "确认方案，开始配比"
                    : "重新确认方案"
                }}</el-button
              >
            </div>
            <div v-if="!session.planConfirmedAt || timelinePlanExpanded" class="agent-plan__hint">
              {{
                session.planConfirmedAt
                  ? "该营养方案已确认生效；如需修改约束可在对话中直接说明。"
                  : planConfirmBlockedReason
                    ? "完成待确认问题并更新为最终方案后，将自动开放确认入口。"
                    : session.phase === "PLAN"
                      ? "确认后直接进入食材与宏量配比；有问题请直接回复要改的地方。"
                      : "方案已修订，待重新确认；确认后继续调配当前配方。"
              }}
            </div>

          </div>

          <div
            v-else-if="item.kind === 'selection' && session?.selection"
            class="agent-plan"
            :class="{ 'agent-plan--confirmed': Boolean(session?.selectionConfirmedAt) }"
            data-agent-card="selection"
            :data-catalog-starter-card="isCatalogStarter ? 'true' : undefined"
          >
            <template v-if="isCatalogStarter">
              <div class="agent-starter-head">
                <div class="agent-plan__title">
                  {{
                    isCatalogMergedStarter
                      ? `特殊健康需求 · 约束与首发食材确认（${session?.selectionConfirmedAt ? "已确认" : "待确认"}）`
                      : `首发差异化食材推荐（${session?.selectionConfirmedAt ? "已确认" : "待确认"}）`
                  }}
                </div>
                <div class="agent-starter-head__right">
                  <el-tag
                    size="small"
                    :type="isCatalogMergedStarter ? 'warning' : 'success'"
                    effect="light"
                  >
                    {{
                      isCatalogMergedStarter
                        ? "特殊健康需求 · 含加严约束"
                        : "FEDIAF 通用标准 · 跳过营养方案"
                    }}
                  </el-tag>
                  <el-button
                    v-if="session?.selectionConfirmedAt"
                    size="small"
                    text
                    type="primary"
                    data-testid="toggle-confirmed-selection-btn"
                    @click="timelineSelectionExpanded = !timelineSelectionExpanded"
                  >
                    {{ timelineSelectionExpanded ? "收起详情" : "展开详情" }}
                  </el-button>
                </div>
              </div>

              <div
                v-if="session?.selectionConfirmedAt && !timelineSelectionExpanded"
                class="agent-plan__collapsed-summary"
              >
                <div v-if="session?.selection?.summary" class="agent-plan__summary">
                  {{ session.selection.summary }}
                </div>
                <div class="agent-plan__collapsed-chips">
                  <el-tag
                    v-for="food in selectionFoodItems"
                    :key="food.name"
                    size="small"
                    type="success"
                    effect="plain"
                  >
                    {{ food.name }}
                  </el-tag>
                </div>
              </div>

              <template v-if="!session?.selectionConfirmedAt || timelineSelectionExpanded">
              <template v-if="isCatalogMergedStarter && session?.plan">
                <div class="agent-plan__summary">{{ planSummary }}</div>
                <div class="agent-plan__section-title">
                  加严数值约束（{{ session.plan.constraints.length }} 条 · 点击可看双板块依据）
                </div>
                <table
                  v-if="session.plan.constraints.length"
                  class="agent-plan__table"
                >
                  <thead>
                    <tr>
                      <th>约束</th>
                      <th>范围</th>
                      <th>单位</th>
                      <th>依据详情</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr
                      v-for="constraint in session.plan.constraints"
                      :key="constraint.key"
                    >
                      <td>{{ constraint.label }}</td>
                      <td>
                        {{
                          formatPlanRange(
                            constraint.min,
                            constraint.max,
                            constraint.unit,
                            constraint.nutrientUnit,
                          )
                        }}
                      </td>
                      <td :title="planUnitHint(constraint.unit) || undefined">
                        {{ planUnitLabel(constraint.unit) }}
                      </td>
                      <td>
                        <el-button
                          size="small"
                          text
                          type="primary"
                          data-testid="starter-constraint-basis-btn"
                          @click="openConstraintBasisDetail(constraint)"
                        >
                          {{ constraint.source || "查看依据" }} ⓘ
                        </el-button>
                        <div
                          v-if="constraintGroundingBadges(constraint).length"
                          class="agent-grounding-badges"
                        >
                          <el-tag
                            v-for="badge in constraintGroundingBadges(constraint)"
                            :key="badge.key"
                            size="small"
                            :type="badge.tagType"
                            effect="light"
                            :data-testid="badge.testId"
                            class="agent-grounding-badge"
                          >
                            {{ badge.label }}
                          </el-tag>
                        </div>
                      </td>
                    </tr>
                  </tbody>
                </table>
                <template v-if="visiblePlanNonNutrient.length">
                  <div class="agent-plan__section-title">
                    非数值约束（{{ visiblePlanNonNutrient.length }} 条）
                  </div>
                  <table class="agent-plan__table">
                    <thead>
                      <tr>
                        <th>项目</th>
                        <th>要求</th>
                        <th>备注</th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr
                        v-for="nonNum in visiblePlanNonNutrient"
                        :key="nonNum.key"
                      >
                        <td>{{ nonNum.label }}</td>
                        <td>{{ nonNum.value }}{{ nonNum.unit || "" }}</td>
                        <td>
                          <el-button
                            size="small"
                            text
                            type="primary"
                            data-testid="starter-nonnutrient-basis-btn"
                            @click="openNonNutrientBasisDetail(nonNum)"
                          >
                            {{ nonNum.note || "查看依据" }} ⓘ
                          </el-button>
                          <div
                            v-if="nonNutrientGroundingBadges(nonNum).length"
                            class="agent-grounding-badges"
                          >
                            <el-tag
                              v-for="badge in nonNutrientGroundingBadges(nonNum)"
                              :key="badge.key"
                              size="small"
                              :type="badge.tagType"
                              effect="light"
                              :data-testid="badge.testId"
                              class="agent-grounding-badge"
                            >
                              {{ badge.label }}
                            </el-tag>
                          </div>
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </template>
                <div v-if="planRationale" class="agent-plan__rationale">
                  <div class="agent-plan__rationale-title">定位说明</div>
                  <div class="agent-plan__rationale-text">{{ planRationale }}</div>
                </div>
                <div
                  v-if="advisoryReviewNotes.length"
                  class="agent-advisory-card"
                  data-testid="plan-advisory-review-card"
                >
                  <div class="agent-advisory-card__head">
                    <span class="agent-advisory-card__title">AI 复核提醒</span>
                    <span class="agent-advisory-card__sub">仅供参考，不阻断确认</span>
                  </div>
                  <ul class="agent-advisory-card__list">
                    <li
                      v-for="(note, idx) in advisoryReviewNotes"
                      :key="`${note.targetKey || 'note'}-${idx}`"
                      class="agent-advisory-card__item"
                      :data-severity="note.severity"
                    >
                      <el-tag
                        size="small"
                        :type="note.severity === 'WARN' ? 'warning' : 'info'"
                        effect="light"
                        class="agent-advisory-card__tag"
                      >
                        {{ note.severity === "WARN" ? "关注" : "参考" }}
                      </el-tag>
                      <span class="agent-advisory-card__msg">{{ note.message }}</span>
                    </li>
                  </ul>
                </div>
              </template>

              <div class="agent-plan__summary">{{ session?.selection?.summary }}</div>
              <el-alert
                v-if="session?.selection?.overusedAvoided?.length"
                type="info"
                :closable="false"
                show-icon
                class="agent-overused-alert"
                :title="`已避开同分类高频食材：${session?.selection?.overusedAvoided?.map((a) => `${a.name}（${a.usedCount}次）`).join('、')}`"
              />

              <div class="agent-starter-groups">
                <div
                  v-for="group in groupedSelectionItems"
                  :key="group.category"
                  class="agent-starter-group"
                >
                  <div class="agent-starter-group__title">{{ group.category }}</div>
                  <div
                    v-for="(food, idx) in group.items"
                    :key="`${group.category}-${food.name}-${idx}`"
                    class="agent-starter-food-row"
                  >
                    <el-checkbox
                      :model-value="selectionChecked.includes(food.name)"
                      :disabled="Boolean(session?.selectionConfirmedAt)"
                      @change="toggleSelectionChecked(food.name, $event)"
                    />
                    <div class="agent-starter-food-main">
                      <div class="agent-starter-food-top">
                        <span class="agent-starter-food-name">{{ food.name }}</span>
                        <el-tag
                          v-if="food.missingPurchasePrice"
                          size="small"
                          type="warning"
                          effect="plain"
                        >
                          待补采购价
                        </el-tag>
                        <span
                          v-if="typeof food.usedCount === 'number'"
                          class="agent-starter-usage"
                        >
                          在架 {{ food.usedCount }} 次
                        </span>
                        <span class="agent-starter-status">
                          {{ dataStatusLabel(food.dataStatus) }}
                        </span>
                        <el-button
                          v-if="food.dataStatus === 'MISSING'"
                          size="small"
                          text
                          type="primary"
                          @click="openIngredientCreation(food)"
                          >新增原料</el-button
                        >
                        <el-button
                          v-if="food.dataStatus === 'NEEDS_PROFILE'"
                          size="small"
                          text
                          type="primary"
                          @click="openIngredientProfile(food)"
                          >去补档案</el-button
                        >
                      </div>
                      <div v-if="food.reason" class="agent-starter-food-reason">
                        {{ food.reason }}
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              <el-alert
                v-if="unavailableCheckedSelectionItems.length"
                class="agent-selection-block"
                type="error"
                :closable="false"
                show-icon
                :title="`有 ${unavailableCheckedSelectionItems.length} 项勾选的食材未匹配或营养档案不全`"
              >
                <template #default>
                  <div>
                    {{
                      unavailableCheckedSelectionItems
                        .map((item) => `${item.name}（${dataStatusLabel(item.dataStatus)}）`)
                        .join("、")
                    }}
                  </div>
                  <div>
                    这些食材解决前不能进入配方编辑；不想要的可以直接取消勾选。可以让 AI 判断同物异名，或先补原料/营养档案。
                  </div>
                </template>
              </el-alert>
              <div
                v-if="uncheckedUnavailableCount > 0"
                class="agent-plan__table-note"
              >
                另有 {{ uncheckedUnavailableCount }} 项不可用食材已取消勾选，不会带入配方；补好原料或档案后在对话里说一声，AI 会重新提交清单并刷新匹配状态。
              </div>

              <div
                v-if="session?.phase === 'SELECT' && !session?.selectionConfirmedAt"
                class="agent-plan__actions"
              >
                <el-button
                  size="small"
                  type="primary"
                  data-testid="confirm-catalog-starter-btn"
                  :loading="deciding"
                  :disabled="
                    running ||
                    Boolean(pendingAsk) ||
                    selectionChecked.length === 0 ||
                    unavailableCheckedSelectionItems.length > 0
                  "
                  @click="approveCatalogStarter"
                >
                  {{ isCatalogMergedStarter ? "确认约束并按这组开配" : "按这组食材开配" }}
                </el-button>
              </div>
              <div v-if="pendingAsk" class="agent-plan__table-note">
                请先完成下方待确认选择题后，再确认首发组合。
              </div>
              <div class="agent-plan__hint">
                {{
                  session?.selectionConfirmedAt
                    ? "已按该组首发食材进入定量配比。"
                    : isCatalogMergedStarter
                      ? "一次确认加严约束与首发食材后，直接进入定量配比。"
                      : "确认首发食材后，直接按 FEDIAF 通用标准进入定量配比。"
                }}
              </div>
              </template>
            </template>
            <template v-else>
            <div class="agent-plan__head-row">
              <div class="agent-plan__title">
                食材候选{{
                  session.selectionConfirmedAt ? "（已确认）" : "（待确认）"
                }}
              </div>
              <el-button
                v-if="session.selectionConfirmedAt"
                size="small"
                text
                type="primary"
                data-testid="toggle-confirmed-selection-btn"
                @click="timelineSelectionExpanded = !timelineSelectionExpanded"
              >
                {{ timelineSelectionExpanded ? "收起详情" : "展开详情" }}
              </el-button>
            </div>
            <div class="agent-plan__summary">{{ session.selection.summary }}</div>
            <div
              v-if="session.selectionConfirmedAt && !timelineSelectionExpanded"
              class="agent-plan__collapsed-chips"
            >
              <el-tag
                v-for="food in selectionFoodItems"
                :key="food.name"
                size="small"
                type="success"
                effect="plain"
              >
                {{ food.name }}
              </el-tag>
            </div>
            <template v-if="!session.selectionConfirmedAt || timelineSelectionExpanded">
            <table class="agent-plan__table">
              <thead>
                <tr>
                  <th>选中</th>
                  <th>名称</th>
                  <th>理由</th>
                  <th>状态</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="(item, index) in selectionFoodItems" :key="index">
                  <td>
                    <el-checkbox
                      :model-value="selectionChecked.includes(item.name)"
                      :disabled="Boolean(session.selectionConfirmedAt)"
                      @change="toggleSelectionChecked(item.name, $event)"
                    />
                  </td>
                  <td>{{ item.name }}</td>
                  <td>{{ item.reason }}</td>
                  <td>
                    <div class="agent-selection-status">
                      <span>{{ dataStatusLabel(item.dataStatus) }}</span>
                      <el-button
                        v-if="item.dataStatus === 'MISSING'"
                        size="small"
                        text
                        type="primary"
                        @click="openIngredientCreation(item)"
                        >新增原料</el-button
                      >
                      <el-button
                        v-if="item.dataStatus === 'NEEDS_PROFILE'"
                        size="small"
                        text
                        type="primary"
                        @click="openIngredientProfile(item)"
                        >去补档案</el-button
                      >
                    </div>
                  </td>
                </tr>
              </tbody>
            </table>
            <div class="agent-plan__table-note">
              只列食材；补剂等配方评估出营养缺口后，在配方编辑阶段再补。
            </div>
            <el-alert
              v-if="unavailableCheckedSelectionItems.length"
              class="agent-selection-block"
              type="error"
              :closable="false"
              show-icon
              :title="`有 ${unavailableCheckedSelectionItems.length} 项勾选的食材未匹配或营养档案不全`"
            >
              <template #default>
                <div>
                  {{
                    unavailableCheckedSelectionItems
                      .map((item) => `${item.name}（${dataStatusLabel(item.dataStatus)}）`)
                      .join("、")
                  }}
                </div>
                <div>
                  这些食材解决前不能进入配方编辑；不想要的可以直接取消勾选。可以让 AI 判断同物异名，或先补原料/营养档案。
                </div>
              </template>
            </el-alert>
            <div
              v-if="uncheckedUnavailableCount > 0"
              class="agent-plan__table-note"
            >
              另有 {{ uncheckedUnavailableCount }} 项不可用食材已取消勾选，不会带入配方；补好原料或档案后在对话里说一声，AI 会重新提交清单并刷新匹配状态。
            </div>

            <div
              v-if="!session.planConfirmedAt"
              class="agent-plan__table-note"
            >
              营养方案刚改过，请先点上方方案卡的“重新确认方案”，再确认选材。
            </div>

            <div
              v-if="session.phase === 'SELECT' && !session.selectionConfirmedAt"
              class="agent-plan__actions"
            >
              <el-button
                size="small"
                type="primary"
                :loading="deciding"
                :disabled="
                  running ||
                  !session.planConfirmedAt ||
                  selectionChecked.length === 0 ||
                  unavailableCheckedSelectionItems.length > 0
                "
                @click="approveSelection"
                >确认选材，开始设计</el-button
              >
            </div>
            <div class="agent-plan__hint">
              {{
                session.selectionConfirmedAt
                  ? "选材已确认；可在对话里继续调整配方。"
                  : "确认后进入配方编辑阶段；想删减食材，可以直接在下面告诉 AI。"
              }}
            </div>
            </template>
            </template>

          </div>
        </template>

        <details v-if="toolMessages.length" class="agent-tool-log">
          <summary>
            执行记录 · {{ toolMessages.length }} 条（点击展开）
          </summary>
          <div class="agent-tool-log__list">
            <div
              v-for="message in toolMessages"
              :key="message.id"
              class="agent-tool-log__item"
            >
              <div class="agent-tool-log__name">
                <span>{{ formatToolStepTitle(message.toolName) }}</span>
                <span
                  v-if="formatToolStepSummary(message)"
                  class="agent-tool-log__summary"
                >
                  · {{ formatToolStepSummary(message) }}
                </span>
              </div>
              <pre class="agent-tool-log__body">{{ message.content }}</pre>
            </div>
          </div>
        </details>

        <div v-if="session?.lastError" class="agent-error">
          {{ session.lastError }}
        </div>

        <div
          v-if="session?.supplementProposal?.items?.length"
          class="agent-plan agent-supplement"
        >
          <div class="agent-plan__title">补剂提案（待确认）</div>
          <div
            v-if="session.supplementProposal.summary"
            class="agent-plan__summary"
          >
            {{ session.supplementProposal.summary }}
          </div>
          <table class="agent-plan__table">
            <thead>
              <tr>
                <th>
                  <el-checkbox
                    :model-value="allSupplementChecked"
                    :indeterminate="someSupplementChecked"
                    @change="toggleAllSupplements"
                  />
                </th>
                <th>补剂</th>
                <th>克数</th>
                <th>补什么</th>
                <th>理由</th>
              </tr>
            </thead>
            <tbody>
              <tr
                v-for="(item, index) in session.supplementProposal.items"
                :key="index"
              >
                <td>
                  <el-checkbox
                    :model-value="supplementChecked.includes(index)"
                    @change="toggleSupplementChecked(index, $event)"
                  />
                </td>
                <td>{{ item.name }}</td>
                <td>{{ item.weightG }} g</td>
                <td>{{ item.label || item.fieldPath }}</td>
                <td>{{ item.reason }}</td>
              </tr>
            </tbody>
          </table>
          <div class="agent-plan__actions">
            <el-button
              size="small"
              type="primary"
              :loading="decidingSupplement"
              :disabled="supplementChecked.length === 0"
              @click="decideSupplement('ACCEPT')"
              >加入配方（{{ supplementChecked.length }} 项）</el-button
            >
            <el-button
              size="small"
              :loading="decidingSupplement"
              @click="decideSupplement('DECLINE')"
              >不加</el-button
            >
          </div>
          <div class="agent-plan__hint">
            已选 {{ supplementChecked.length }} / 共
            {{ session.supplementProposal.items.length }} 项；只加入勾选的项，
            点“加入配方”才写入配方。
          </div>
        </div>

        <div
          v-if="pendingAsk && currentAskQuestion"
          class="agent-plan agent-ask agent-ask-stepper"
          data-agent-ask-stepper
        >
          <div class="agent-ask-stepper__header">
            <div class="agent-plan__title agent-ask-stepper__title">
              {{
                pendingAsk.title ||
                (pendingAsk.questions.length > 1
                  ? "定方案前，请先逐题确认"
                  : "AI 需要您先确认")
              }}
            </div>
            <span
              v-if="pendingAsk.questions.length > 1"
              class="agent-ask-stepper__progress"
            >
              第 {{ askStepIndex + 1 }} / {{ pendingAsk.questions.length }} 题
            </span>
          </div>

          <div
            v-if="pendingAsk.questions.length > 1"
            class="agent-ask-stepper__steps"
          >
            <button
              v-for="(q, idx) in pendingAsk.questions"
              :key="q.id"
              type="button"
              class="agent-ask-stepper__step-pill"
              :class="{
                'is-active': idx === askStepIndex,
                'is-answered': isQuestionAnswered(q, askAnswers[q.id]),
              }"
              @click="askStepIndex = idx"
            >
              <span class="agent-ask-stepper__step-num">
                {{ isQuestionAnswered(q, askAnswers[q.id]) ? "✓" : idx + 1 }}
              </span>
              <span class="agent-ask-stepper__step-label">问题 {{ idx + 1 }}</span>
            </button>
          </div>

          <div class="agent-ask-stepper__question">
            <span>{{ currentAskQuestion.question }}</span>
            <el-tag
              v-if="currentAskQuestion.allowMultiple"
              size="small"
              effect="plain"
              type="info"
              class="agent-ask-stepper__multi-tag"
              >可多选</el-tag
            >
          </div>

          <div class="agent-ask-stepper__options">
            <button
              v-for="(option, optIdx) in currentAskQuestion.options"
              :key="option"
              type="button"
              class="agent-ask-stepper__option"
              :class="{
                'is-selected': isAskOptionSelected(
                  currentAskQuestion.id,
                  option,
                ),
              }"
              @click="toggleAskOption(currentAskQuestion, option)"
            >
              <span
                class="agent-ask-stepper__indicator"
                :class="{
                  'is-checkbox': currentAskQuestion.allowMultiple,
                  'is-selected': isAskOptionSelected(
                    currentAskQuestion.id,
                    option,
                  ),
                }"
              >
                <span
                  v-if="isAskOptionSelected(currentAskQuestion.id, option)"
                  class="agent-ask-stepper__check"
                  >{{ currentAskQuestion.allowMultiple ? "✓" : "" }}</span
                >
              </span>
              <span class="agent-ask-stepper__option-index"
                >{{ optIdx + 1 }}.</span
              >
              <span class="agent-ask-stepper__option-text">{{
                parseOptionLabel(option).label
              }}</span>
              <span
                v-if="parseOptionLabel(option).recommended"
                class="agent-ask-stepper__rec-tag"
                >推荐</span
              >
            </button>

            <div
              class="agent-ask-stepper__option agent-ask-stepper__option--other"
              :class="{
                'is-selected': Boolean(
                  askAnswers[currentAskQuestion.id]?.useOther,
                ),
              }"
              @click="selectAskOther(currentAskQuestion)"
            >
              <span
                class="agent-ask-stepper__indicator"
                :class="{
                  'is-checkbox': currentAskQuestion.allowMultiple,
                  'is-selected': Boolean(
                    askAnswers[currentAskQuestion.id]?.useOther,
                  ),
                }"
              >
                <span
                  v-if="askAnswers[currentAskQuestion.id]?.useOther"
                  class="agent-ask-stepper__check"
                  >{{ currentAskQuestion.allowMultiple ? "✓" : "" }}</span
                >
              </span>
              <span class="agent-ask-stepper__option-text">
                其他 / 补充说明
              </span>
            </div>
            <el-input
              v-if="askAnswers[currentAskQuestion.id]?.useOther"
              :model-value="askAnswers[currentAskQuestion.id]?.customText ?? ''"
              size="small"
              class="agent-ask-stepper__custom-input"
              placeholder="请输入您的具体要求或补充说明…"
              @update:model-value="
                setAskCustomText(currentAskQuestion.id, String($event ?? ''))
              "
              @keydown.enter.exact.prevent="handleAskStepEnter"
            />
          </div>

          <div class="agent-ask-stepper__footer">
            <div class="agent-ask-stepper__footer-left">
              <el-button
                v-if="askStepIndex > 0"
                size="small"
                @click="askStepIndex -= 1"
                >上一题</el-button
              >
              <el-button
                v-if="
                  pendingAsk.questions.length > 1 && canApplyAllRecommended
                "
                size="small"
                text
                type="primary"
                @click="applyAllRecommendedAnswers"
                >全部按推荐</el-button
              >
            </div>
            <div class="agent-ask-stepper__footer-right">
              <el-button
                v-if="askStepIndex < pendingAsk.questions.length - 1"
                size="small"
                type="primary"
                :disabled="!currentAskAnswered"
                @click="askStepIndex += 1"
                >下一题</el-button
              >
              <el-button
                v-else
                size="small"
                type="primary"
                :loading="sending"
                :disabled="!allAskQuestionsAnswered || sending || running"
                @click="submitAskAnswers"
                >{{
                  session?.phase === "PLAN"
                    ? "提交回答，生成方案"
                    : "提交回答"
                }}</el-button
              >
            </div>
          </div>
          <div
            v-if="
              pendingAsk.questions.length > 1 &&
              askStepIndex === pendingAsk.questions.length - 1 &&
              !allAskQuestionsAnswered
            "
            class="agent-plan__hint"
          >
            还有未完成的题目，请点击上方题号补选后再提交。
          </div>
        </div>

        <div
          v-if="session?.status === 'COMPLETED'"
          class="agent-plan agent-complete"
        >
          <div class="agent-plan__title">配方设计已完成</div>
          <div class="agent-plan__summary">
            {{
              isCatalogMode
                ? "配方食材、补剂与营养评估已写入当前阶段草稿。如需继续调整可直接发消息，确认无误后在页面顶部打开「入仓检查」生成制作步骤并入仓，再通过「系列发布」一键补齐展示资料。"
                : "配方食材、补剂与营养评估已写入当前草稿。如需继续调整可直接发消息，确认无误后在页面顶部打开「收尾与交付」。"
            }}
          </div>
        </div>
      </div>

      <div class="agent-compose">
        <el-input
          v-model="input"
          type="textarea"
          :rows="3"
          resize="none"
          :disabled="sending || running"
          :placeholder="
            running
              ? closing
                ? 'AI 还在收尾，可点停止'
                : 'AI 正在设计…'
              : '例如：做个鸭肉低脂的成犬主食'
          "
          @keydown.enter.exact.prevent="send"
        />
        <div class="agent-compose__actions">
          <span class="agent-hint">
            {{
              running
                ? closing
                  ? "正在收尾 · 可点停止"
                  : "正在运行"
                : "Enter 发送，Shift+Enter 换行"
            }}
          </span>
          <el-button
            v-if="running"
            size="small"
            type="danger"
            plain
            @click="stop"
            >停止</el-button
          >
          <el-button
            size="small"
            type="primary"
            :loading="sending"
            :disabled="!input.trim() || sending || running"
            @click="send"
            >发送</el-button
          >
        </div>
      </div>
    </div>
    <el-dialog
      v-model="constraintDetailVisible"
      :title="constraintDetail?.title || '约束依据详情'"
      width="540px"
      append-to-body
    >
      <div v-if="constraintDetail" class="constraint-detail-body">
        <div class="constraint-detail-row">
          <span class="constraint-detail-label">当前目标</span>
          <span class="constraint-detail-value">{{ constraintDetail.targetText }}</span>
          <el-tag
            v-if="resolveSourceTypeLabel(constraintDetail)"
            size="small"
            :type="sourceTypeTagType(constraintDetail.sourceType)"
            effect="plain"
          >
            {{ resolveSourceTypeLabel(constraintDetail) }}
          </el-tag>
          <el-tag
            v-if="constraintDetail.valueSourceGradeBadge"
            size="small"
            :type="constraintDetail.valueSourceGradeBadge.tagType"
            effect="light"
            data-testid="modal-grounding-grade-badge"
          >
            {{ constraintDetail.valueSourceGradeBadge.label }}
          </el-tag>
          <el-tag
            v-if="constraintDetail.academicReadStatusBadge"
            size="small"
            :type="constraintDetail.academicReadStatusBadge.tagType"
            effect="light"
            data-testid="modal-grounding-academic-status-badge"
          >
            {{ constraintDetail.academicReadStatusBadge.label }}
          </el-tag>
          <el-tag
            v-if="constraintDetail.quoteStatusBadge"
            size="small"
            :type="constraintDetail.quoteStatusBadge.tagType"
            effect="light"
            data-testid="modal-grounding-quote-unverified-badge"
          >
            {{ constraintDetail.quoteStatusBadge.label }}
          </el-tag>
        </div>
        <div
          v-if="constraintDetail.safetyWarning"
          class="constraint-detail-warning"
        >
          ⚠ {{ constraintDetail.safetyWarning }}
        </div>
        <div class="constraint-detail-section">
          <div class="constraint-detail-section__title">一、设立依据</div>
          <div class="constraint-detail-section__text">
            {{ constraintDetail.establishmentBasis || "未单独填写设立依据" }}
          </div>
        </div>
        <div class="constraint-detail-section">
          <div class="constraint-detail-section__title">二、结论依据</div>
          <div v-if="constraintDetail.sourceReference" class="constraint-detail-source">
            来源：{{ constraintDetail.sourceReference }}
          </div>
          <div v-if="safeExternalUrl(constraintDetail.sourceUrl)" class="constraint-detail-url-row">
            <a
              :href="safeExternalUrl(constraintDetail.sourceUrl)"
              target="_blank"
              rel="noopener noreferrer"
              class="constraint-detail-url"
              data-testid="constraint-source-url"
            >
              查看原始学术文献（{{ formatHostLabel(constraintDetail.sourceUrl) }}） ↗
            </a>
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
            {{ constraintDetail.conclusionBasis || "以当前配方定位与评估标准为准" }}
          </div>
        </div>
      </div>
    </el-dialog>
  </DefineAgentBody>

  <div v-if="docked" class="agent-docked">
    <div
      v-if="!hideDockedTitle || hasDockedStatusTags"
      class="agent-docked__header"
      :class="{ 'agent-docked__header--sub': hideDockedTitle }"
    >
      <ReuseAgentHeader />
    </div>
    <div class="agent-docked__content">
      <ReuseAgentBody />
    </div>
  </div>
  <el-drawer
    v-else
    v-model="visible"
    :size="'min(460px, 100%)'"
    :modal="false"
    modal-penetrable
    :lock-scroll="false"
    :close-on-click-modal="false"
    class="agent-drawer"
    @open="handleOpen"
  >
    <template #header>
      <ReuseAgentHeader />
    </template>
    <ReuseAgentBody />
  </el-drawer>
</template>

<script setup lang="ts">
import {
  computed,
  defineComponent,
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  watch,
  type VNode,
} from "vue";
import { ElMessage, ElMessageBox } from "element-plus";
import {
  recipeDesignerApi,
  type AgentMessage,
  type AgentNutritionPlan,
  type AgentPlanConstraint,
  type AgentPlanNonNutrient,
  type AgentSession,
  type InheritablePlanSource,
} from "@/api/recipeDesigner";
import type { CrossFamilyPlanNotice } from "@/types/recipeDesigner";
import { renderAgentMarkdown } from "@/utils/recipeDesigner/agentMarkdown";
import {
  formatPlanConstraintBadge,
  formatPlanRange,
  planUnitHint,
  planUnitLabel,
} from "@/utils/recipeDesigner/planConstraints";
import {
  academicReadStatusBadge,
  findItemGroundingFlag,
  getAdvisoryReviewNotes,
  quoteStatusBadge,
  valueSourceGradeBadge,
  type GroundingBadgeSpec,
  type PlanCitationAudit,
} from "@/utils/recipeDesigner/planGroundingBadges";
import { agentScrollTarget } from "@/views/RecipeDesigner/agentScrollTarget";
import { buildAgentTimeline } from "@/views/RecipeDesigner/agentTimeline";
import {
  buildRecommendedAnswers,
  createEmptyAskAnswers,
  extractPlanPendingQuestions,
  formatAskSubmission,
  hasRecommendedOptions,
  isQuestionAnswered,
  parseOptionLabel,
  parsePendingAsk,
  type AgentAskAnswerDraft,
  type AgentAskQuestion,
  type AgentAskState,
} from "@/views/RecipeDesigner/agentAsk";
import {
  formatInheritedConfirmedAt,
  resolveInheritPlanAction,
} from "@/views/RecipeDesigner/agentInheritPlan";
import { sameSelectionCatalog } from "@/views/RecipeDesigner/selectionCatalog";
import { buildStageCopyAiPrompt } from "@/utils/recipeDesigner/catalogSeriesDisplay";

let planTablesSlot: (() => VNode[]) | undefined;
let agentHeaderSlot: (() => VNode[]) | undefined;
let agentBodySlot: (() => VNode[]) | undefined;
const DefinePlanTables = defineComponent((_, { slots }) => () => {
  planTablesSlot = slots.default;
  return null;
});
const ReusePlanTables = defineComponent(() => () => planTablesSlot?.() ?? null);
const DefineAgentHeader = defineComponent((_, { slots }) => () => {
  agentHeaderSlot = slots.default;
  return null;
});
const ReuseAgentHeader = defineComponent(() => () => agentHeaderSlot?.() ?? null);
const DefineAgentBody = defineComponent((_, { slots }) => () => {
  agentBodySlot = slots.default;
  return null;
});
const ReuseAgentBody = defineComponent(() => () => agentBodySlot?.() ?? null);

const props = defineProps<{
  modelValue: boolean;
  draftId: string;
  docked?: boolean;
  designMode?: "ORDER" | "CATALOG";
  currentItemCount?: number;
  compactContext?: boolean;
  hideDockedTitle?: boolean;
  showMergeTabAction?: boolean;
  showPositioningLink?: boolean;
}>();
const isCatalogMode = computed(() => props.designMode === "CATALOG");
const emit = defineEmits<{
  (event: "update:modelValue", value: boolean): void;
  (event: "draft-changed"): void;
  (event: "open-launch-readiness"): void;
  (event: "open-taxonomy"): void;
  (event: "open-positioning"): void;
  (event: "taxonomy-changed"): void;
  (event: "toggle-layout"): void;
  (event: "running-changed", value: boolean): void;
  (
    event: "session-updated",
    payload: {
      workingTargets: AgentPlanConstraint[];
      catalogMode: "ROUTINE" | "SPECIAL";
    },
  ): void;
}>();

const visible = computed({
  get: () => props.modelValue,
  set: (value: boolean) => emit("update:modelValue", value),
});

const session = ref<AgentSession | null>(null);
const messages = ref<AgentMessage[]>([]);
const designStage = ref<"FOOD" | "SUPPLEMENT" | null>(null);
const workingTargets = ref<AgentPlanConstraint[]>([]);
const catalogMode = ref<"ROUTINE" | "SPECIAL">("ROUTINE");
const effectiveTaxonomyLinks = ref<
  Array<{
    kindId: string;
    kindCode: string;
    kindName: string;
    nodeId: string;
    nodePath: string;
  }>
>([]);
const crossFamilyPlanNotice = ref<CrossFamilyPlanNotice | null>(null);
const constraintDetailVisible = ref(false);
const constraintDetail = ref<{
  title: string;
  targetText: string;
  sourceType?: "KB" | "ACADEMIC_WEB" | "USER_SPECIFIED";
  sourceUrl?: string;
  valueSourceGradeBadge?: GroundingBadgeSpec | null;
  academicReadStatusBadge?: GroundingBadgeSpec | null;
  quoteStatusBadge?: GroundingBadgeSpec | null;
  safetyWarning?: string;
  establishmentBasis: string;
  conclusionBasis: string;
  sourceReference: string;
  sourceQuote: string;
  sourceQuoteZh: string;
} | null>(null);
const advisoryReviewNotes = computed(() =>
  getAdvisoryReviewNotes(session.value?.citationAudit),
);
const pendingRevisionAudit = computed<PlanCitationAudit | null>(
  () => session.value?.citationAudit?.pendingRevisionAudit ?? null,
);
const pendingRevisionAdvisoryNotes = computed(() =>
  getAdvisoryReviewNotes(pendingRevisionAudit.value),
);
const lastConfirmedOrderPlan = ref<{
  sourceDraftId: string;
  sourceOrderId: string;
  sourceOrderNo: string;
  recipeName: string;
  confirmedAt: string;
  hasSubstantialChange: boolean;
  changes: string[];
  reviewNote?: string | null;
  semanticReviewed?: boolean;
} | null>(null);
const inheritingHistory = ref(false);
const inheritableSeriesPlan = ref<{
  sourceDraftId: string;
  lifeStage: string;
  lifeStageLabel: string;
  recipeName: string;
  isRecommendedTemplate: boolean;
  confirmedAt: string;
  constraintCount: number;
  nonNutrientCount: number;
  summary: string;
  requiresReconfirmation?: boolean;
} | null>(null);
const inheritingSeries = ref(false);
const confirmedRegeneratePlan = ref(false);
const pendingPlanRevision = ref<AgentNutritionPlan | null>(null);
const decidingRevision = ref(false);
/** 本单里可沿用的已确认方案；跟当前草稿无关，所以单独存。 */
const inheritablePlan = ref<InheritablePlanSource | null>(null);
const inheriting = ref(false);
/** 旧选材可能含补剂；选材卡不展示补剂。 */
const selectionFoodItems = computed(() =>
  (session.value?.selection?.items ?? []).filter(
    (item) => item.kind !== "SUPPLEMENT",
  ),
);
const unavailableSelectionItems = computed(() =>
  selectionFoodItems.value.filter((item) => item.dataStatus !== "AVAILABLE"),
);
const unavailableCheckedSelectionItems = computed(() =>
  selectionFoodItems.value.filter(
    (item) =>
      selectionChecked.value.includes(item.name) &&
      item.dataStatus !== "AVAILABLE",
  ),
);
/** 已取消勾选的不可用食材数量：只提示，不再阻断确认。 */
const uncheckedUnavailableCount = computed(
  () =>
    unavailableSelectionItems.value.length -
    unavailableCheckedSelectionItems.value.length,
);
const selectionChecked = ref<string[]>([]);

let selectionCatalog: string[] = [];

watch(
  () => selectionFoodItems.value.map((item) => item.name),
  (names) => {
    // 轮询刷新时 selection 是新对象；成员没变就保留用户取消的勾。
    if (sameSelectionCatalog(selectionCatalog, names)) return;
    selectionCatalog = [...names];
    selectionChecked.value = [...names];
  },
  { immediate: true },
);

function toggleSelectionChecked(name: string, checked: unknown) {
  const set = new Set(selectionChecked.value);
  if (Boolean(checked)) set.add(name);
  else set.delete(name);
  selectionChecked.value = [...set];
}

/** 补剂提案逐条勾选：默认全选；轮询刷新只要提案内容没变就保留用户的勾。 */
const supplementItems = computed(
  () => session.value?.supplementProposal?.items ?? [],
);
const supplementChecked = ref<number[]>([]);
let supplementCatalog = "";

watch(
  () =>
    supplementItems.value
      .map((item) => `${item.nutritionFoodId}|${item.fieldPath}|${item.weightG}`)
      .join(","),
  (catalog) => {
    if (supplementCatalog === catalog) return;
    supplementCatalog = catalog;
    supplementChecked.value = supplementItems.value.map((_, index) => index);
  },
  { immediate: true },
);

const allSupplementChecked = computed(
  () =>
    supplementItems.value.length > 0 &&
    supplementChecked.value.length === supplementItems.value.length,
);
const someSupplementChecked = computed(
  () =>
    supplementChecked.value.length > 0 && !allSupplementChecked.value,
);

function toggleSupplementChecked(index: number, checked: unknown) {
  const set = new Set(supplementChecked.value);
  if (Boolean(checked)) set.add(index);
  else set.delete(index);
  supplementChecked.value = [...set].sort((left, right) => left - right);
}

function toggleAllSupplements(checked: unknown) {
  supplementChecked.value = Boolean(checked)
    ? supplementItems.value.map((_, index) => index)
    : [];
}

const MEDICATION_PATTERN =
  /用药|药物|处方|服药|口服|注射|抗生素|止痛药|激素/i;

function stripMedicationText(text: string) {
  return text
    .split(/(?<=[。；;！？!?\n])/)
    .filter((sentence) => !MEDICATION_PATTERN.test(sentence))
    .join("")
    .trim();
}

const planSummary = computed(() =>
  stripMedicationText(session.value?.plan?.summary ?? ""),
);
const planRationale = computed(() =>
  stripMedicationText(session.value?.plan?.rationale ?? ""),
);
const planPendingQuestions = computed(() =>
  extractPlanPendingQuestions(planRationale.value),
);

/**
 * 理由与建议的折叠（2026-11-29）。
 *
 * 过去按“字数 > 600”显示展开按钮，但折叠高度只有 180px：
 * 一段 160 字的理由已经超过 7 行，却没有按钮，永久只看得到一半。
 * 现在按真实渲染高度判断，只有真的被裁掉才出现展开/收起。
 */
const RATIONALE_COLLAPSE_HEIGHT = 180;
const confirmedPlanExpanded = ref(false);
const timelinePlanExpanded = ref(false);
const timelineSelectionExpanded = ref(false);
const rationaleRef = ref<HTMLElement | null>(null);
const rationaleExpanded = ref(false);
const rationaleOverflow = ref(false);
const rationaleCollapsed = computed(
  () => rationaleOverflow.value && !rationaleExpanded.value,
);

function toggleTimelinePlanExpanded() {
  timelinePlanExpanded.value = !timelinePlanExpanded.value;
  if (timelinePlanExpanded.value) {
    void nextTick(measureRationale);
  }
}

function jumpToConfirmedPlanCard() {
  timelinePlanExpanded.value = true;
  void nextTick(() => {
    measureRationale();
    if (!scrollToCard("plan")) {
      scrollToCard("selection");
    }
  });
}

function measureRationale() {
  const element = rationaleRef.value;
  if (!element) {
    rationaleOverflow.value = false;
    return;
  }
  // scrollHeight 是完整内容高度，折叠与否都能量；再加 2px 容差避免亚像素误判。
  rationaleOverflow.value =
    element.scrollHeight > RATIONALE_COLLAPSE_HEIGHT + 2;
}

watch(planRationale, async () => {
  rationaleExpanded.value = false;
  await nextTick();
  measureRationale();
});

function handleViewportResize() {
  if (props.modelValue) measureRationale();
}
const visiblePlanNonNutrient = computed(() =>
  (session.value?.plan?.nonNutrient ?? []).filter(
    (item) =>
      !MEDICATION_PATTERN.test(
        `${item.key ?? ""} ${item.label ?? ""} ${item.value ?? ""}`,
      ),
  ),
);

const finishReadiness = computed<{
  ready?: boolean;
  blockers?: Array<{ message?: string }>;
  warnings?: Array<{ message?: string }>;
} | null>(() => {
  const finishMessages = messages.value.filter(
    (message) => message.role === "TOOL" && message.toolName === "finish",
  );
  const last = finishMessages[finishMessages.length - 1];
  if (!last) return null;
  try {
    const parsed = JSON.parse(last.content);
    return parsed?.data?.readiness ?? null;
  } catch {
    return null;
  }
});

/** 方案/选材卡按提交位置插入时间线；确认后原地保留为折叠摘要卡，避免对话历史断层。 */
const hasStandalonePlanTool = computed(() =>
  messages.value.some(
    (m) =>
      m.role === "TOOL" &&
      (m.toolName === "propose_plan" || m.toolName === "revise_plan"),
  ),
);
const isCatalogStarter = computed(() => {
  const starterMode = session.value?.selection?.catalogMode;
  return (
    isCatalogMode.value &&
    Boolean(session.value?.selection) &&
    (starterMode === "ROUTINE" || starterMode === "SPECIAL") &&
    (session.value?.phase === "SELECT" ||
      Boolean(session.value?.selectionConfirmedAt))
  );
});
const isCatalogMergedStarter = computed(
  () =>
    isCatalogStarter.value &&
    session.value?.selection?.catalogMode === "SPECIAL" &&
    Boolean(session.value?.plan) &&
    (!session.value?.planConfirmedAt || !hasStandalonePlanTool.value),
);
const planCardVisible = computed(
  () => Boolean(session.value?.plan) && !isCatalogMergedStarter.value,
);
const selectionCardVisible = computed(
  () =>
    Boolean(session.value?.selection) &&
    (!session.value?.selection?.catalogMode ||
      session.value?.phase === "SELECT" ||
      Boolean(session.value?.selectionConfirmedAt)),
);
const groupedSelectionItems = computed(() => {
  const groups = new Map<string, typeof selectionFoodItems.value>();
  for (const item of selectionFoodItems.value) {
    const category = item.category11?.trim() || "其他食材";
    const list = groups.get(category) ?? [];
    list.push(item);
    groups.set(category, list);
  }
  return Array.from(groups.entries()).map(([category, items]) => ({
    category,
    items,
  }));
});
const catalogQuickStartLabel = computed(() => {
  const labels = effectiveTaxonomyLinks.value
    .map((l) => l.nodePath.split(/[›/]/).pop()?.trim() || l.nodePath)
    .filter(Boolean);
  return labels.length > 0 ? labels.join(" · ") : "当前定位";
});
const hasDockedStatusTags = computed(() =>
  Boolean(
    session.value ||
      designStageLabel.value ||
      (canRevert.value && session.value && !running.value),
  ),
);
const compactActiveConstraintCount = computed(() => {
  const formalCount = session.value?.planConfirmedAt
    ? (session.value.plan?.constraints?.length ?? 0) +
      visiblePlanNonNutrient.value.length
    : 0;
  return formalCount + workingTargets.value.length;
});
const timeline = computed(() =>
  buildAgentTimeline({
    messages: messages.value,
    planCardVisible: planCardVisible.value,
    selectionCardVisible: selectionCardVisible.value,
  }),
);
const toolMessages = computed(() =>
  messages.value.filter((message) => message.role === "TOOL"),
);
const input = ref("");
const sending = ref(false);
const deciding = ref(false);
const decidingSupplement = ref(false);
const canRevert = ref(false);
const reverting = ref(false);
/** 后端运行锁：会话状态之外，"这轮还在跑"的权威信号。 */
const runActive = ref(false);

/**
 * 这轮是否还在跑。
 *
 * 不能只看会话状态：补剂提案、人工决定这些动作会先把状态写成
 * WAITING_USER，但后台循环可能还没退出（2026-11-29：状态写着"等你回答"，
 * 循环还在空转，抽屉因此藏了"停止"，用户发什么都 409）。
 * runActive 由后端按运行锁给出，能覆盖这段"状态已变、循环未退"的空窗。
 */
const running = computed(
  () => session.value?.status === "RUNNING" || runActive.value,
);
/** 状态已经不是运行中，但后台还在收尾：这时也要给"停止"入口。 */
const closing = computed(
  () => runActive.value && session.value?.status !== "RUNNING",
);

const pendingAsk = computed<AgentAskState | null>(() => {
  if (running.value) return null;
  return parsePendingAsk(messages.value);
});

const planConfirmBlockedReason = computed(() => {
  if (pendingAsk.value) {
    return "还有待确认问题尚未回答，请先完成下方选择题，待 AI 更新为最终方案后再确认。";
  }
  if (planPendingQuestions.value.length > 0) {
    return `方案理由中仍有 ${planPendingQuestions.value.length} 项待确认问题，暂不开放开始配比；请先回复确认，或点右侧按钮转为选择题逐项确认。`;
  }
  return "";
});

const askStepIndex = ref(0);
const askAnswers = ref<Record<string, AgentAskAnswerDraft>>({});
let activeAskMessageId = "";

watch(
  pendingAsk,
  (next) => {
    if (!next) {
      activeAskMessageId = "";
      askStepIndex.value = 0;
      askAnswers.value = {};
      return;
    }
    // 轮询刷新时同一条 ask 不重置已选内容。
    if (next.messageId === activeAskMessageId) return;
    activeAskMessageId = next.messageId;
    askStepIndex.value = 0;
    askAnswers.value = createEmptyAskAnswers(next);
  },
  { immediate: true },
);

const currentAskQuestion = computed<AgentAskQuestion | null>(() => {
  if (!pendingAsk.value) return null;
  return (
    pendingAsk.value.questions[askStepIndex.value] ??
    pendingAsk.value.questions[0] ??
    null
  );
});

const currentAskAnswered = computed(() => {
  if (!currentAskQuestion.value) return false;
  return isQuestionAnswered(
    currentAskQuestion.value,
    askAnswers.value[currentAskQuestion.value.id],
  );
});

const allAskQuestionsAnswered = computed(() => {
  if (!pendingAsk.value) return false;
  return pendingAsk.value.questions.every((q) =>
    isQuestionAnswered(q, askAnswers.value[q.id]),
  );
});

const canApplyAllRecommended = computed(() =>
  pendingAsk.value ? hasRecommendedOptions(pendingAsk.value) : false,
);

function isAskOptionSelected(questionId: string, option: string): boolean {
  const draft = askAnswers.value[questionId];
  return Boolean(draft && draft.selected.includes(option));
}

function toggleAskOption(question: AgentAskQuestion, option: string) {
  const existing = askAnswers.value[question.id] ?? {
    selected: [],
    useOther: false,
    customText: "",
  };
  if (question.allowMultiple) {
    const nextSelected = existing.selected.includes(option)
      ? existing.selected.filter((item) => item !== option)
      : [...existing.selected, option];
    askAnswers.value[question.id] = {
      ...existing,
      selected: nextSelected,
    };
    return;
  }
  askAnswers.value[question.id] = {
    selected: [option],
    useOther: false,
    customText: "",
  };
}

function selectAskOther(question: AgentAskQuestion) {
  const existing = askAnswers.value[question.id] ?? {
    selected: [],
    useOther: false,
    customText: "",
  };
  if (question.allowMultiple) {
    askAnswers.value[question.id] = {
      ...existing,
      useOther: !existing.useOther,
    };
    return;
  }
  askAnswers.value[question.id] = {
    selected: [],
    useOther: true,
    customText: existing.customText,
  };
}

function setAskCustomText(questionId: string, value: string) {
  const existing = askAnswers.value[questionId] ?? {
    selected: [],
    useOther: true,
    customText: "",
  };
  askAnswers.value[questionId] = {
    ...existing,
    customText: value,
  };
}

function applyAllRecommendedAnswers() {
  if (!pendingAsk.value) return;
  askAnswers.value = buildRecommendedAnswers(pendingAsk.value);
  askStepIndex.value = Math.max(0, pendingAsk.value.questions.length - 1);
  ElMessage.success("已按推荐选中全部选项，确认无误后点击提交即可");
}

function handleAskStepEnter() {
  if (!pendingAsk.value || !currentAskAnswered.value) return;
  if (askStepIndex.value < pendingAsk.value.questions.length - 1) {
    askStepIndex.value += 1;
    return;
  }
  if (allAskQuestionsAnswered.value) {
    void submitAskAnswers();
  }
}

function sendAskOption(option: string) {
  input.value = option;
  void send();
}

function submitAskAnswers() {
  if (!pendingAsk.value || !allAskQuestionsAnswered.value) return;
  const text = formatAskSubmission(
    pendingAsk.value,
    askAnswers.value,
    session.value?.phase === "PLAN",
  );
  if (!text) return;
  sendAskOption(text);
}

function convertPlanPendingToAsk() {
  if (running.value || sending.value) return;
  sendAskOption(
    "请把上面方案末尾的待确认问题整理成选择题（调用 ask 的 questions 数组）让我逐项选择，选完后再直接给出最终可确认的营养方案。",
  );
}
const loading = ref(false);
const scrollRef = ref<HTMLElement | null>(null);
const stickToBottom = ref(true);
let timer: number | null = null;
let finalRefreshTimer: number | null = null;
let lastEditMessageId: string | null = null;
let lastSetTaxonomyMessageId: string | null = null;
let lastTaxonomySignature: string | null = null;
let lastAssistantMessageId: string | null = null;
const previousStatus = ref<string | null>(null);

/**
 * 本单已有确认方案时，第 2 份不必等 AI 重新生成：
 * 方案卡上方给一个“沿用这两组约束”的入口。条件都在纯函数里判定。
 */
const inheritPlanAction = computed(() =>
  resolveInheritPlanAction({
    source: inheritablePlan.value,
    session: session.value,
    running: running.value,
  }),
);
const showInheritBanner = computed(() => inheritPlanAction.value !== "none");
const showHistoryReuseBanner = computed(
  () =>
    Boolean(lastConfirmedOrderPlan.value) &&
    !session.value?.planConfirmedAt &&
    !running.value &&
    !showInheritBanner.value,
);
const showSeriesReuseBanner = computed(
  () =>
    Boolean(inheritableSeriesPlan.value) &&
    !session.value?.planConfirmedAt &&
    !running.value &&
    !showInheritBanner.value &&
    !showHistoryReuseBanner.value,
);
const designStageLabel = computed(() => {
  if (session.value?.phase !== "DESIGN") return "";
  if (designStage.value === "FOOD") return "阶段1 · 食材与宏量";
  if (designStage.value === "SUPPLEMENT") return "阶段2 · 补剂与评估";
  return "";
});
const statusLabel = computed(() => {
  const status = session.value?.status;
  if (runActive.value && status !== "RUNNING") return "正在收尾";
  if (status === "RUNNING") return "运行中";
  if (status === "WAITING_USER") return "等你回答";
  if (status === "COMPLETED") return "已完成";
  if (status === "FAILED") return "失败";
  if (status === "STOPPED") return "已停止";
  if (status === "INTERRUPTED") return "已中断";
  return "已结束";
});
const phaseLabel = computed(() => {
  const phase = session.value?.phase;
  if (phase === "PLAN") return "方案确认";
  if (phase === "SELECT") return "选材";
  if (phase === "DESIGN") return "配方编辑";
  return "";
});

const statusType = computed(() => {
  const status = session.value?.status;
  if (status === "RUNNING") return "primary";
  if (status === "FAILED") return "danger";
  if (status === "WAITING_USER") return "warning";
  return "info";
});

let inheritablePlanRequestSeq = 0;

async function loadInheritablePlan() {
  if (!props.draftId) return;
  const reqSeq = ++inheritablePlanRequestSeq;
  try {
    const res = await recipeDesignerApi.getInheritablePlan(props.draftId);
    if (reqSeq !== inheritablePlanRequestSeq) return;
    inheritablePlan.value = res;
  } catch {
    if (reqSeq !== inheritablePlanRequestSeq) return;
    // 拿不到就不提示，不影响正常设计流程。
    inheritablePlan.value = null;
  }
}

/**
 * 沿用本单已确认方案的两组约束：不用等 AI 先生成一份再覆盖。
 * 后端会建好（或复用）会话，点完刷新就能看到方案卡。
 */
async function inheritPlanConstraints() {
  if (inheriting.value || running.value) return;
  inheriting.value = true;
  try {
    await recipeDesignerApi.inheritAgentPlan(props.draftId);
    await loadSession();
    ElMessage.success("已沿用本单已确认方案的两组约束，请确认");
  } catch {
    // API 拦截器提示
  } finally {
    inheriting.value = false;
  }
}

async function reuseHistoryPlan() {
  if (!lastConfirmedOrderPlan.value || inheritingHistory.value || running.value) {
    return;
  }
  inheritingHistory.value = true;
  try {
    await recipeDesignerApi.inheritHistoryAgentPlan(props.draftId, {
      sourceDraftId: lastConfirmedOrderPlan.value.sourceDraftId,
      confirm: false,
    });
    await loadSession();
    emit("draft-changed");
    ElMessage.success("已载入历史方案，请核对下方明细后确认");
  } catch {
    // API 拦截器提示
  } finally {
    inheritingHistory.value = false;
  }
}

async function reuseSeriesPlan() {
  if (!inheritableSeriesPlan.value || inheritingSeries.value || running.value) {
    return;
  }
  const sourceStageLabel = inheritableSeriesPlan.value.lifeStageLabel;
  inheritingSeries.value = true;
  try {
    const res = await recipeDesignerApi.inheritSeriesAgentPlan(props.draftId, {
      sourceDraftId: inheritableSeriesPlan.value.sourceDraftId,
      confirm: !inheritableSeriesPlan.value.requiresReconfirmation,
    });
    await loadSession();
    emit("draft-changed");
    if (res?.phase === "DESIGN") {
      ElMessage.success(
        `已沿用同系列「${sourceStageLabel}」方案，开始食材与宏量配比`,
      );
    } else {
      ElMessage.success(
        `已载入「${sourceStageLabel}」参考方案至待确认区，请核查安全界限后手动确认`,
      );
    }
  } catch {
    // API 拦截器提示
  } finally {
    inheritingSeries.value = false;
  }
}

let sessionRequestSeq = 0;

async function loadSession() {
  if (!props.draftId) return;
  const reqSeq = ++sessionRequestSeq;
  const result = await recipeDesignerApi.getAgentSession(props.draftId);
  if (reqSeq !== sessionRequestSeq) return;
  const scrollElement = scrollRef.value;
  const wasNearBottom = scrollElement
    ? isNearBottom(scrollElement)
    : stickToBottom.value;
  const previousScrollTop = scrollElement?.scrollTop ?? 0;
  session.value = result?.session ?? null;
  messages.value = result?.messages ?? [];
  designStage.value = result?.designStage ?? null;
  workingTargets.value = Array.isArray(result?.workingTargets)
    ? result.workingTargets
    : [];
  catalogMode.value = result?.catalogMode ?? "ROUTINE";
  const nextTaxonomyLinks = Array.isArray(result?.effectiveTaxonomyLinks)
    ? result.effectiveTaxonomyLinks
    : [];
  const nextTaxonomySignature = nextTaxonomyLinks
    .map((link) => `${link.kindCode}:${link.nodeId}`)
    .sort()
    .join("|");
  const setTaxMsgs = messages.value.filter(
    (msg) => msg.toolName === "set_series_taxonomy",
  );
  const lastSetTaxMsg = setTaxMsgs[setTaxMsgs.length - 1];
  const hasNewSetTax = Boolean(
    lastSetTaxMsg && lastSetTaxMsg.id !== lastSetTaxonomyMessageId,
  );
  const isInitialTaxonomyLoad = lastTaxonomySignature === null;
  const taxonomyUpdatedAfterLoad =
    !isInitialTaxonomyLoad && nextTaxonomySignature !== lastTaxonomySignature;
  if (lastSetTaxMsg) {
    lastSetTaxonomyMessageId = lastSetTaxMsg.id;
  }
  lastTaxonomySignature = nextTaxonomySignature;
  effectiveTaxonomyLinks.value = nextTaxonomyLinks;
  if (taxonomyUpdatedAfterLoad || (!isInitialTaxonomyLoad && hasNewSetTax)) {
    emit("taxonomy-changed");
  }
  crossFamilyPlanNotice.value = result?.crossFamilyPlanNotice ?? null;
  emit("session-updated", {
    workingTargets: workingTargets.value,
    catalogMode: catalogMode.value,
  });
  lastConfirmedOrderPlan.value = result?.lastConfirmedOrderPlan ?? null;
  inheritableSeriesPlan.value = result?.inheritableSeriesPlan ?? null;
  pendingPlanRevision.value = result?.pendingPlanRevision ?? null;
  runActive.value = Boolean(result?.runActive);
  const isInitialLoad = lastAssistantMessageId === null;
  const lastAssistant = [...messages.value]
    .reverse()
    .find((message) => message.role === "ASSISTANT");
  const hasNewAssistant = Boolean(
    lastAssistant && lastAssistant.id !== lastAssistantMessageId,
  );
  if (lastAssistant) lastAssistantMessageId = lastAssistant.id;
  await nextTick();
  const nextScrollElement = scrollRef.value;
  if (wasNearBottom || isInitialLoad) {
    // 卡片可能紧挨在最新回复上面；这时滚到卡片，别把带按钮的卡片顶出屏幕。
    const scrollTarget =
      hasNewAssistant && lastAssistant
        ? agentScrollTarget(timeline.value, lastAssistant.id)
        : null;
    const scrolledToReply = scrollTarget
      ? scrollTarget.type === "card"
        ? scrollToCard(scrollTarget.kind)
        : scrollToMessage(scrollTarget.id)
      : false;
    if (!scrolledToReply) scrollToBottom(true);
  } else if (nextScrollElement) {
    // 用户正在看上面的内容：轮询刷新时保持原来的滚动位置，不要强制拉到底部。
    nextScrollElement.scrollTop = previousScrollTop;
  }
  syncTimer();

  // Agent 改了草稿后，编辑器右侧的原料/总重不会自动更新；
  // 每出现一条新的 edit_recipe 执行记录，或本轮运行结束，通知父组件重载草稿。
  const edits = messages.value.filter(
    (message) => message.toolName === "edit_recipe",
  );
  const lastEdit = edits[edits.length - 1];
  if (lastEdit && lastEdit.id !== lastEditMessageId) {
    lastEditMessageId = lastEdit.id;
    emit("draft-changed");
  }

  const status = session.value?.status ?? null;
  if (previousStatus.value === "RUNNING" && status !== "RUNNING") {
    emit("draft-changed");
    // 后端可能在把 status 改成 WAITING_USER 的同一时刻才写入最后一条
    // ASSISTANT 消息；这一轮轮询容易只拿到状态、拿不到回复。
    // 停止轮询前再补拉一次，避免“执行记录有、AI 最后一句没显示”。
    scheduleFinalRefresh();
  }
  previousStatus.value = status;
}

function scheduleFinalRefresh() {
  if (finalRefreshTimer !== null) window.clearTimeout(finalRefreshTimer);
  finalRefreshTimer = window.setTimeout(() => {
    finalRefreshTimer = null;
    void loadSession();
  }, 600);
}

function syncTimer() {
  if (running.value && timer === null) {
    timer = window.setInterval(() => void loadSession(), 1500);
  }
  if (!running.value && timer !== null) {
    window.clearInterval(timer);
    timer = null;
  }
}

async function send() {
  const text = input.value.trim();
  if (!text || sending.value || running.value) return;

  // 防误操作安全阀：老客复购且档案/订单无实质变化时，首次发消息重新生成方案前拦截提醒。
  if (
    !session.value?.plan &&
    !session.value?.planConfirmedAt &&
    lastConfirmedOrderPlan.value &&
    !lastConfirmedOrderPlan.value.hasSubstantialChange &&
    !confirmedRegeneratePlan.value
  ) {
    try {
      const reviewSuffix = lastConfirmedOrderPlan.value.reviewNote
        ? `（${lastConfirmedOrderPlan.value.reviewNote}）`
        : "";
      await ElMessageBox.confirm(
        `经核对，爱犬最新档案与订单相比上一单（${lastConfirmedOrderPlan.value.sourceOrderNo}《${lastConfirmedOrderPlan.value.recipeName}》）无实质变化${reviewSuffix}，建议直接沿用原方案，避免误操作打乱既有营养管理基线。`,
        "检测到档案与订单无实质变化",
        {
          type: "warning",
          confirmButtonText: "直接沿用上次方案",
          cancelButtonText: "仍要重新生成",
          distinguishCancelAndClose: true,
        },
      );
      await reuseHistoryPlan();
      return;
    } catch (action) {
      if (action !== "cancel") {
        // 点右上角关闭或 Esc：取消发送，不误触发
        return;
      }
      confirmedRegeneratePlan.value = true;
    }
  }

  sending.value = true;
  // 先乐观显示用户消息；接口慢或刷新失败时，至少不会“发了没反应”。
  const optimisticId = `temp-${Date.now()}`;
  messages.value.push({
    id: optimisticId,
    seq: Number.MAX_SAFE_INTEGER,
    role: "USER",
    content: text,
    createdAt: new Date().toISOString(),
  });
  input.value = "";
  stickToBottom.value = true;
  await nextTick();
  scrollToBottom(true);
  try {
    await recipeDesignerApi.startAgentRun(props.draftId, text);
    await loadSession();
  } catch {
    // 发送失败：撤回乐观消息，把文字放回输入框，用户不用重打。
    messages.value = messages.value.filter(
      (message) => message.id !== optimisticId,
    );
    input.value = text;
  } finally {
    sending.value = false;
  }
}

function dataStatusLabel(status?: string): string {
  if (status === "AVAILABLE") return "可用";
  if (status === "MISSING") return "原料库没有";
  if (status === "NEEDS_PROFILE") return "营养档案不全";
  return "状态未知";
}

function openIngredientCreation(item: { name: string }) {
  const url = `/ingredients/ai-agent?line=FOOD&name=${encodeURIComponent(item.name)}`;
  window.open(url, "_blank", "noopener");
}

function openIngredientProfile(item: { name: string }) {
  const url = `/ingredients?keyword=${encodeURIComponent(item.name)}`;
  window.open(url, "_blank", "noopener");
}

async function approvePlan() {
  if (!session.value || deciding.value || running.value) return;
  deciding.value = true;
  try {
    await recipeDesignerApi.confirmAgentPlan(props.draftId, "APPROVE");
    await loadSession();
    emit("draft-changed");
  } finally {
    deciding.value = false;
  }
}

const pendingPlanRevisionDiff = computed(() => {
  const next = pendingPlanRevision.value;
  const current = session.value?.plan ?? null;
  const pendingAudit = pendingRevisionAudit.value;
  type RevisionDiffChange = {
    action: "ADDED" | "REMOVED" | "MODIFIED";
    label: string;
    before?: string;
    after?: string;
    badges?: Array<GroundingBadgeSpec & { key: string; testId: string }>;
  };
  type RevisionFallbackItem = {
    label: string;
    badges: Array<GroundingBadgeSpec & { key: string; testId: string }>;
  };
  if (!next) {
    return {
      summaryChanged: false,
      changes: [] as RevisionDiffChange[],
      fallbackItems: [] as RevisionFallbackItem[],
    };
  }
  const changes: RevisionDiffChange[] = [];
  const oldNumeric = new Map(
    (current?.constraints ?? []).map((c) => [c.key, c]),
  );
  const newNumeric = new Map(
    (next.constraints ?? []).map((c) => [c.key, c]),
  );
  for (const [key, item] of newNumeric) {
    const prev = oldNumeric.get(key);
    const afterText = formatPlanConstraintBadge(item);
    const badges = buildItemGroundingBadges("constraint", item, pendingAudit);
    if (!prev) {
      changes.push({
        action: "ADDED",
        label: item.label,
        after: afterText,
        badges,
      });
    } else {
      const beforeText = formatPlanConstraintBadge(prev);
      if (beforeText !== afterText) {
        changes.push({
          action: "MODIFIED",
          label: item.label,
          before: beforeText,
          after: afterText,
          badges,
        });
      }
    }
  }
  for (const [key, prev] of oldNumeric) {
    if (!newNumeric.has(key)) {
      changes.push({
        action: "REMOVED",
        label: prev.label,
        before: formatPlanConstraintBadge(prev),
      });
    }
  }
  const oldNon = new Map(
    (current?.nonNutrient ?? []).map((n) => [n.key, n]),
  );
  const newNon = new Map(
    (next.nonNutrient ?? []).map((n) => [n.key, n]),
  );
  for (const [key, item] of newNon) {
    const prev = oldNon.get(key);
    const afterText = `${item.value}${item.unit || ""}`;
    const badges = buildItemGroundingBadges("nonNutrient", item, pendingAudit);
    if (!prev) {
      changes.push({
        action: "ADDED",
        label: item.label,
        after: afterText,
        badges,
      });
    } else {
      const beforeText = `${prev.value}${prev.unit || ""}`;
      if (beforeText !== afterText) {
        changes.push({
          action: "MODIFIED",
          label: item.label,
          before: beforeText,
          after: afterText,
          badges,
        });
      }
    }
  }
  for (const [key, prev] of oldNon) {
    if (!newNon.has(key)) {
      changes.push({
        action: "REMOVED",
        label: prev.label,
        before: `${prev.value}${prev.unit || ""}`,
      });
    }
  }
  const fallbackItems: RevisionFallbackItem[] = [];
  if (changes.length === 0) {
    for (const item of next.constraints ?? []) {
      const badges = buildItemGroundingBadges("constraint", item, pendingAudit);
      if (badges.length > 0) {
        fallbackItems.push({ label: item.label, badges });
      }
    }
    for (const item of next.nonNutrient ?? []) {
      const badges = buildItemGroundingBadges("nonNutrient", item, pendingAudit);
      if (badges.length > 0) {
        fallbackItems.push({ label: item.label, badges });
      }
    }
  }
  const summaryChanged = Boolean(
    current && current.summary?.trim() !== next.summary?.trim(),
  );
  return { summaryChanged, changes, fallbackItems };
});

async function confirmPlanRevision() {
  if (!pendingPlanRevision.value || decidingRevision.value || running.value) return;
  decidingRevision.value = true;
  try {
    await recipeDesignerApi.confirmAgentPlanRevision(props.draftId);
    ElMessage.success("已确认覆盖更新营养方案");
    await loadSession();
    emit("draft-changed");
  } catch {
    // API 拦截器提示
  } finally {
    decidingRevision.value = false;
  }
}

async function cancelPlanRevision() {
  if (!pendingPlanRevision.value || decidingRevision.value || running.value) return;
  decidingRevision.value = true;
  try {
    await recipeDesignerApi.cancelAgentPlanRevision(props.draftId);
    ElMessage.info("已取消修订，保留原有方案");
    await loadSession();
  } catch {
    // API 拦截器提示
  } finally {
    decidingRevision.value = false;
  }
}

async function revertRun() {
  if (!session.value || reverting.value) return;
  try {
    await ElMessageBox.confirm(
      "撤销本次 AI 运行？配方会回到这次运行前的状态；运行后你手动改过的内容不会被覆盖。",
      "撤销本次 AI 运行",
      {
        type: "warning",
        confirmButtonText: "撤销",
        cancelButtonText: "取消",
      },
    );
  } catch {
    return;
  }
  reverting.value = true;
  try {
    await recipeDesignerApi.revertAgentRun(session.value.id);
    ElMessage.success("已撤销本次 AI 运行");
    emit("draft-changed");
    await loadSession();
  } catch {
    // API 拦截器提示
  } finally {
    reverting.value = false;
  }
}

async function decideSupplement(decision: "ACCEPT" | "DECLINE") {
  if (!session.value || decidingSupplement.value) return;
  if (decision === "ACCEPT" && supplementChecked.value.length === 0) {
    ElMessage.warning("先勾选要加入的补剂，或点“不加”");
    return;
  }
  decidingSupplement.value = true;
  try {
    const result = await recipeDesignerApi.decideAgentSupplement(
      props.draftId,
      decision,
      decision === "ACCEPT" ? supplementChecked.value : undefined,
    );
    if (decision === "ACCEPT") {
      const total = session.value?.supplementProposal?.items.length ?? 0;
      const skipped = Math.max(0, total - result.accepted);
      ElMessage.success(
        `已加入 ${result.accepted} 项补剂${skipped ? `，另有 ${skipped} 项未加入` : ""}`,
      );
      emit("draft-changed");
    } else {
      ElMessage.success("已忽略补剂提案");
    }
    await loadSession();
  } catch {
    // API 拦截器提示
  } finally {
    decidingSupplement.value = false;
  }
}

const TOOL_DISPLAY_TITLES: Record<string, string> = {
  read_design_context: "读取本单设计上下文",
  read_catalog_gap_analysis: "产品线货架空白分析",
  set_series_taxonomy: "自动挂接需求分类",
  start_routine_catalog_design: "常规日常主食直接开配",
  read_taxonomy: "读取需求分类在架竞品",
  read_series_stages: "读取同系列五阶段进度",
  read_catalog_ingredient_stats: "统计全产品线食材频次",
  kb_catalog: "浏览知识库专题目录",
  kb_find: "检索本地知识库",
  kb_read: "阅读本地知识库原文",
  academic_web_search: "学术联网检索",
  academic_web_read: "阅读学术文献原文",
  propose_plan: "提交营养方案待确认",
  revise_plan: "提交营养方案修订",
  edit_recipe: "写入/调整配方原料",
  preview_macros: "试算能量与宏量构成",
  finish_food_stage: "主食材与宏量达标切换",
  solve_supplements: "求解精密补剂组合",
  assess: "全项营养评估复核",
  finish: "完成本轮配方设计",
};

function formatToolStepTitle(toolName?: string | null): string {
  const key = String(toolName ?? "").trim();
  if (!key) return "工具";
  return TOOL_DISPLAY_TITLES[key] ? `${TOOL_DISPLAY_TITLES[key]}（${key}）` : key;
}

function formatToolStepSummary(message: AgentMessage): string {
  const raw = String(message.content ?? "").trim();
  if (!raw) return "";
  try {
    const parsed = JSON.parse(raw) as { ok?: boolean; summary?: string; error?: { message?: string } };
    if (parsed?.summary) return String(parsed.summary);
    if (parsed?.ok === false && parsed.error?.message) {
      return `失败：${parsed.error.message}`;
    }
  } catch {
    // 非 JSON 回显直接返回截断文本
  }
  return "";
}

function resolveSourceTypeLabel(item?: {
  sourceType?: "KB" | "ACADEMIC_WEB" | "USER_SPECIFIED";
  citationId?: string | null;
  sourceReference?: string | null;
  sourceQuote?: string | null;
} | null): string {
  if (!item) return "";
  if (item.sourceType === "ACADEMIC_WEB") return "学术联网";
  if (item.sourceType === "USER_SPECIFIED") return "人工指定";
  if (item.sourceType === "KB") return "本地知识库";
  // 历史未标记 sourceType 的条款：仅在带有知识库引用字段时展示「本地知识库」，避免误标旧定制单狗狗档案忌口
  if (
    String(item.citationId ?? "").trim() ||
    String(item.sourceReference ?? "").trim() ||
    String(item.sourceQuote ?? "").trim()
  ) {
    return "本地知识库";
  }
  return "";
}

function sourceTypeTagType(
  sourceType?: "KB" | "ACADEMIC_WEB" | "USER_SPECIFIED",
): "success" | "warning" | "info" {
  if (sourceType === "ACADEMIC_WEB") return "success";
  if (sourceType === "USER_SPECIFIED") return "warning";
  return "info";
}

function safeExternalUrl(url?: string | null): string {
  const raw = String(url ?? "").trim();
  if (!raw) return "";
  try {
    const parsed = new URL(raw);
    return parsed.protocol === "https:" || parsed.protocol === "http:"
      ? parsed.toString()
      : "";
  } catch {
    return "";
  }
}

function formatHostLabel(url?: string | null): string {
  const safe = safeExternalUrl(url);
  if (!safe) return "";
  try {
    return new URL(safe).hostname.replace(/^www\./u, "");
  } catch {
    return safe;
  }
}

function buildItemGroundingBadges(
  section: "constraint" | "nonNutrient",
  item: {
    key: string;
    sourceType?: "KB" | "ACADEMIC_WEB" | "USER_SPECIFIED";
    valueSourceGrade?:
      | "SOURCE_EXACT"
      | "SOURCE_DERIVED"
      | "CLINICAL_JUDGMENT"
      | "USER_SPECIFIED";
  },
  audit: PlanCitationAudit | null | undefined = session.value?.citationAudit,
): Array<GroundingBadgeSpec & { key: string; testId: string }> {
  const flag = findItemGroundingFlag(audit, section, item.key);
  const badges: Array<GroundingBadgeSpec & { key: string; testId: string }> =
    [];
  const gradeSpec = valueSourceGradeBadge(
    item.valueSourceGrade ?? flag?.valueSourceGrade,
  );
  if (gradeSpec) {
    badges.push({
      ...gradeSpec,
      key: `grade-${item.valueSourceGrade ?? flag?.valueSourceGrade}`,
      testId: "grounding-grade-badge",
    });
  }
  const academicSpec = academicReadStatusBadge(
    flag?.academicReadStatus,
    item.sourceType,
  );
  if (academicSpec) {
    badges.push({
      ...academicSpec,
      key: `academic-${flag?.academicReadStatus}`,
      testId: "grounding-academic-status-badge",
    });
  }
  const quoteSpec = quoteStatusBadge(flag?.quoteStatus);
  if (quoteSpec) {
    badges.push({
      ...quoteSpec,
      key: `quote-${flag?.quoteStatus}`,
      testId: "grounding-quote-unverified-badge",
    });
  }
  return badges;
}

function constraintGroundingBadges(c: AgentPlanConstraint) {
  return buildItemGroundingBadges("constraint", c);
}

function nonNutrientGroundingBadges(n: AgentPlanNonNutrient) {
  return buildItemGroundingBadges("nonNutrient", n);
}

function openConstraintBasisDetail(c: AgentPlanConstraint) {
  const flag = findItemGroundingFlag(
    session.value?.citationAudit,
    "constraint",
    c.key,
  );
  constraintDetail.value = {
    title: `${c.label || c.key} · 约束依据`,
    targetText: `${formatPlanRange(c.min, c.max, c.unit, c.nutrientUnit)} ${planUnitLabel(c.unit)}`.trim(),
    sourceType: c.sourceType,
    sourceUrl: c.sourceUrl,
    valueSourceGradeBadge: valueSourceGradeBadge(
      c.valueSourceGrade ?? flag?.valueSourceGrade,
    ),
    academicReadStatusBadge: academicReadStatusBadge(
      flag?.academicReadStatus,
      c.sourceType,
    ),
    quoteStatusBadge: quoteStatusBadge(flag?.quoteStatus),
    safetyWarning: c.safetyWarning,
    establishmentBasis: String(c.establishmentBasis ?? "").trim(),
    conclusionBasis: String(c.conclusionBasis ?? c.basis ?? "").trim(),
    sourceReference: String(c.sourceReference ?? c.source ?? "").trim(),
    sourceQuote: String(c.sourceQuote ?? "").trim(),
    sourceQuoteZh: String(c.sourceQuoteZh ?? "").trim(),
  };
  constraintDetailVisible.value = true;
}

function openNonNutrientBasisDetail(n: AgentPlanNonNutrient) {
  const flag = findItemGroundingFlag(
    session.value?.citationAudit,
    "nonNutrient",
    n.key,
  );
  constraintDetail.value = {
    title: `${n.label || n.key} · 约束依据`,
    targetText: `${n.value ?? ""}${n.unit || ""}${n.note ? `（${n.note}）` : ""}`,
    sourceType: n.sourceType,
    sourceUrl: n.sourceUrl,
    valueSourceGradeBadge: valueSourceGradeBadge(
      n.valueSourceGrade ?? flag?.valueSourceGrade,
    ),
    academicReadStatusBadge: academicReadStatusBadge(
      flag?.academicReadStatus,
      n.sourceType,
    ),
    quoteStatusBadge: quoteStatusBadge(flag?.quoteStatus),
    establishmentBasis: String(n.establishmentBasis ?? "").trim(),
    conclusionBasis: String(n.conclusionBasis ?? n.note ?? "").trim(),
    sourceReference: String(n.sourceReference ?? "").trim(),
    sourceQuote: String(n.sourceQuote ?? "").trim(),
    sourceQuoteZh: String(n.sourceQuoteZh ?? "").trim(),
  };
  constraintDetailVisible.value = true;
}

async function startCatalogGapAnalysis() {
  if (sending.value || running.value || !props.draftId) return;
  if ((props.currentItemCount ?? 0) > 0 || effectiveTaxonomyLinks.value.length > 0) {
    return;
  }
  input.value =
    "当前系列暂未配置需求分类，请先扫描全产品线空白分析，结合主蛋白与功能定位差异化给出 2–3 个立项建议供我选择；我确认后请自动帮我挂接分类并推进设计。";
  await send();
}

async function startCatalogQuickDesign() {
  if (sending.value || running.value || !props.draftId) return;
  if ((props.currentItemCount ?? 0) > 0 || effectiveTaxonomyLinks.value.length === 0) {
    return;
  }
  input.value =
    catalogMode.value === "SPECIAL"
      ? `请先对照「${catalogQuickStartLabel.value}」执行主蛋白与定位冲突体检，并结合知识库与学术文献提出营养方案供我确认。`
      : `请先对照「${catalogQuickStartLabel.value}」执行主蛋白与定位冲突体检；若无冲突请按 FEDIAF 通用标准直接开配并一口气完成整份食谱，最后详细说明选材思路与差异化取舍。`;
  await send();
}

async function approveCatalogStarter() {
  if (!session.value || deciding.value) return;
  if (session.value.phase !== "SELECT" || session.value.selectionConfirmedAt) {
    return;
  }
  if (pendingAsk.value) {
    ElMessage.warning("请先回答下方的待确认选择题");
    return;
  }
  if (running.value) {
    ElMessage.warning("AI 正在处理，请等这一轮结束后再确认");
    return;
  }
  if (selectionChecked.value.length === 0) {
    ElMessage.warning("至少要保留一条选材");
    return;
  }
  if (unavailableCheckedSelectionItems.value.length > 0) {
    ElMessage.warning("勾选的食材里还有未匹配或档案不全的，不能开配");
    return;
  }
  deciding.value = true;
  try {
    await recipeDesignerApi.confirmCatalogStarter(
      props.draftId,
      "APPROVE",
      selectionChecked.value,
    );
    await loadSession();
    emit("draft-changed");
  } finally {
    deciding.value = false;
  }
}

async function approveSelection() {
  if (!session.value || deciding.value) return;
  if (running.value) {
    ElMessage.warning("AI 正在处理，请等这一轮结束后再确认");
    return;
  }
  if (!session.value.planConfirmedAt) {
    ElMessage.warning("请先重新确认营养方案");
    return;
  }
  if (selectionChecked.value.length === 0) {
    ElMessage.warning("至少要保留一条选材");
    return;
  }
  if (unavailableCheckedSelectionItems.value.length > 0) {
    ElMessage.warning("勾选的食材里还有未匹配或档案不全的，不能确认选材");
    return;
  }
  deciding.value = true;
  try {
    await recipeDesignerApi.confirmAgentSelection(
      props.draftId,
      "APPROVE",
      selectionChecked.value,
    );
    await loadSession();
  } finally {
    deciding.value = false;
  }
}

async function stop() {
  if (!session.value) return;
  await recipeDesignerApi.stopAgentRun(session.value.id);
  await loadSession();
}

function handleOpen() {
  void loadSession();
  void loadInheritablePlan();
}

function isNearBottom(element: HTMLElement, threshold = 96): boolean {
  return (
    element.scrollHeight - element.scrollTop - element.clientHeight <= threshold
  );
}

function handleScroll() {
  const element = scrollRef.value;
  if (!element) return;
  stickToBottom.value = isNearBottom(element);
}

function scrollToBottom(force = false) {
  if (!force && !stickToBottom.value) return;
  const element = scrollRef.value;
  if (element) element.scrollTop = element.scrollHeight;
}

function scrollToCard(kind: "plan" | "selection"): boolean {
  const container = scrollRef.value;
  if (!container) return false;
  const target = container.querySelector(
    `[data-agent-card="${kind}"]`,
  ) as HTMLElement | null;
  if (!target) return false;
  container.scrollTop = Math.max(0, target.offsetTop - 12);
  return true;
}

function scrollToMessage(messageId: string): boolean {
  const container = scrollRef.value;
  if (!container) return false;
  const target = container.querySelector(
    `[data-message-id="${messageId}"]`,
  ) as HTMLElement | null;
  if (!target) return false;
  container.scrollTop = Math.max(0, target.offsetTop - 12);
  return true;
}

function formatMessageContent(content: string) {
  // 旧消息里写的是“上方”，卡片现在跟随提交位置；统一改成中性说法。
  return content.replace("见上方方案卡表格", "见方案卡表格");
}

watch(
  () => props.draftId,
  () => {
    sessionRequestSeq += 1;
    inheritablePlanRequestSeq += 1;
    if (timer !== null) {
      window.clearInterval(timer);
      timer = null;
    }
    if (finalRefreshTimer !== null) {
      window.clearTimeout(finalRefreshTimer);
      finalRefreshTimer = null;
    }
    runActive.value = false;
    canRevert.value = false;
    confirmedRegeneratePlan.value = false;
    confirmedPlanExpanded.value = false;
    timelinePlanExpanded.value = false;
    timelineSelectionExpanded.value = false;
    session.value = null;
    messages.value = [];
    designStage.value = null;
    pendingPlanRevision.value = null;
    inheritableSeriesPlan.value = null;
    lastConfirmedOrderPlan.value = null;
    constraintDetailVisible.value = false;
    constraintDetail.value = null;
    lastAssistantMessageId = null;
    lastEditMessageId = null;
    lastSetTaxonomyMessageId = null;
    lastTaxonomySignature = null;
    previousStatus.value = null;
    selectionCatalog = [];
    selectionChecked.value = [];
    inheritablePlan.value = null;
    workingTargets.value = [];
    catalogMode.value = "ROUTINE";
    effectiveTaxonomyLinks.value = [];
    crossFamilyPlanNotice.value = null;
  },
);

watch(
  running,
  (value) => emit("running-changed", value),
  { immediate: true },
);

onMounted(() => {
  window.addEventListener("resize", handleViewportResize);
});

onBeforeUnmount(() => {
  window.removeEventListener("resize", handleViewportResize);
  if (timer !== null) {
    window.clearInterval(timer);
    timer = null;
  }
  if (finalRefreshTimer !== null) {
    window.clearTimeout(finalRefreshTimer);
    finalRefreshTimer = null;
  }
});

watch(
  () => props.modelValue,
  (value) => {
    if (!value && timer !== null) {
      window.clearInterval(timer);
      timer = null;
    }
    // 抽屉关闭时内容是隐藏的，量不出高度；每次打开重新量一次。
    if (value) void nextTick(measureRationale);
  },
);

watch(
  () => [props.docked, props.modelValue, props.draftId] as const,
  ([isDocked, isVisible, draftId], prev) => {
    const draftChangedWhileOpen = Boolean(prev && isVisible && draftId && prev[2] !== draftId);
    if (isVisible && draftId && (isDocked || draftChangedWhileOpen)) {
      handleOpen();
    }
  },
  { immediate: true },
);

async function startStageAdjustmentFromCopy(payload: {
  sourceStageLabel: string;
  targetStageLabel: string;
}) {
  if (!props.draftId || running.value || sending.value) return;
  await loadSession();
  const promptText = buildStageCopyAiPrompt(
    payload.sourceStageLabel,
    payload.targetStageLabel,
  );
  if (inheritableSeriesPlan.value && !session.value?.planConfirmedAt) {
    const requiresReview = Boolean(
      inheritableSeriesPlan.value.requiresReconfirmation,
    );
    inheritingSeries.value = true;
    try {
      await recipeDesignerApi.inheritSeriesAgentPlan(props.draftId, {
        sourceDraftId: inheritableSeriesPlan.value.sourceDraftId,
        confirm: !requiresReview,
      });
      await loadSession();
      emit("draft-changed");
    } catch {
      // API 拦截器提示
      return;
    } finally {
      inheritingSeries.value = false;
    }
    if (requiresReview) {
      input.value = promptText;
      ElMessage.info(
        "已复制原料并载入跨阶段参考方案，请先核查并确认安全界限后再发送微调指令",
      );
      return;
    }
  }
  input.value = promptText;
  await send();
}

defineExpose({
  refresh: loadSession,
  startStageAdjustmentFromCopy,
});
</script>

<style scoped>
.agent-selection-status {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.agent-header {
  display: flex;
  align-items: center;
  gap: 8px;
}
.agent-header__title {
  font-weight: 600;
}
.agent-body {
  display: flex;
  flex-direction: column;
  height: 100%;
}
.agent-messages {
  position: relative;
  flex: 1;
  overflow-y: auto;
  padding-right: 4px;
}
.agent-row {
  margin-bottom: 12px;
}
.agent-row--user {
  text-align: right;
}
.agent-who {
  display: block;
  font-size: 12px;
  color: var(--el-text-color-secondary);
  margin-bottom: 4px;
}
.agent-bubble {
  display: inline-block;
  max-width: 92%;
  padding: 8px 10px;
  border-radius: 8px;
  white-space: pre-wrap;
  word-break: break-word;
  background: var(--el-fill-color-light);
  text-align: left;
}
.agent-bubble--markdown {
  white-space: normal;
  font-size: 13px;
  line-height: 1.65;
}
.agent-bubble--markdown :deep(.md-h1),
.agent-bubble--markdown :deep(.md-h2),
.agent-bubble--markdown :deep(.md-h3),
.agent-bubble--markdown :deep(.md-h4) {
  margin: 6px 0 4px;
  font-weight: 600;
  line-height: 1.4;
}
.agent-bubble--markdown :deep(.md-h1) { font-size: 15px; }
.agent-bubble--markdown :deep(.md-h2) { font-size: 14px; }
.agent-bubble--markdown :deep(.md-h3),
.agent-bubble--markdown :deep(.md-h4) { font-size: 13px; }
.agent-bubble--markdown :deep(.md-p) {
  margin: 0 0 6px;
}
.agent-bubble--markdown :deep(.md-p:last-child) {
  margin-bottom: 0;
}
.agent-bubble--markdown :deep(.md-ul),
.agent-bubble--markdown :deep(.md-ol) {
  margin: 4px 0 6px;
  padding-left: 18px;
}
.agent-bubble--markdown :deep(.md-inline-code) {
  padding: 1px 4px;
  border-radius: 3px;
  background: rgba(0, 0, 0, 0.06);
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 12px;
}
.agent-bubble--markdown :deep(.md-table-wrap) {
  overflow-x: auto;
  margin: 6px 0;
}
.agent-bubble--markdown :deep(.md-table) {
  width: 100%;
  border-collapse: collapse;
  font-size: 12px;
}
.agent-bubble--markdown :deep(.md-table th),
.agent-bubble--markdown :deep(.md-table td) {
  border: 1px solid #dcdfe6;
  padding: 4px 6px;
  text-align: left;
}
.agent-bubble--markdown :deep(.md-table th) {
  background: #f5f7fa;
  font-weight: 600;
}
.agent-docked {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
  background: #fff;
}
.agent-docked__header {
  padding: 10px 12px;
  border-bottom: 1px solid #ebeef5;
  background: #fafafa;
  flex-shrink: 0;
}
.agent-docked__content {
  flex: 1;
  min-height: 0;
  padding: 10px 12px 12px;
  overflow: hidden;
  display: flex;
  flex-direction: column;
}
.agent-header__close {
  margin-left: auto;
}
.agent-inherit--history {
  background: #f0f9eb;
  border-color: #c2e7b0;
}
.agent-inherit__diff {
  display: block;
  margin-top: 2px;
  color: #b88230;
  font-size: 12px;
}
.agent-row--user .agent-bubble {
  background: var(--el-color-primary-light-9);
}
.agent-tool-log {
  margin: 6px 0 10px;
  border: 1px solid #ebeef5;
  border-radius: 6px;
  background: #fafafa;
}
.agent-tool-log summary {
  padding: 7px 9px;
  font-size: 12px;
  color: #606266;
  cursor: pointer;
  user-select: none;
}
.agent-tool-log__list {
  max-height: 280px;
  overflow-y: auto;
  padding: 0 9px 8px;
}
.agent-tool-log__item {
  padding: 6px 0;
  border-top: 1px dashed #ebeef5;
}
.agent-tool-log__name {
  font-size: 12px;
  font-weight: 600;
  color: #303133;
  margin-bottom: 2px;
}
.agent-tool-log__body {
  margin: 0;
  max-height: 120px;
  overflow: auto;
  white-space: pre-wrap;
  word-break: break-all;
  font-size: 11px;
  line-height: 1.5;
  color: #909399;
}
.agent-tool {
  font-size: 12px;
  color: var(--el-text-color-secondary);
}
.agent-tool__body {
  max-height: 160px;
  overflow: auto;
  margin: 4px 0 0;
  white-space: pre-wrap;
  word-break: break-all;
}
.agent-inherit {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 10px;
  margin-bottom: 10px;
  padding: 10px 12px;
  border: 1px solid var(--el-color-primary-light-7);
  border-radius: 8px;
  background: var(--el-color-primary-light-9);
}
.agent-inherit__text {
  flex: 1 1 240px;
  font-size: 12px;
  line-height: 1.6;
  color: var(--el-text-color-regular);
}
.agent-inherit__review-note {
  color: var(--el-text-color-secondary);
}
.agent-plan-revision-card {
  margin-bottom: 10px;
  padding: 10px 12px;
  border: 1px solid #f3d19e;
  border-radius: 8px;
  background: #fdf6ec;
}
.agent-plan-revision-card__title {
  font-size: 13px;
  font-weight: 600;
  color: #b88230;
  margin-bottom: 6px;
}
.agent-plan-revision-card__list {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin-bottom: 8px;
}
.agent-plan-revision-card__diff-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  font-size: 12px;
  line-height: 1.5;
  color: #303133;
}
.agent-plan-revision-card__diff-row .diff-label {
  font-weight: 600;
}
.agent-plan-revision-card__diff-row .diff-old {
  color: #909399;
  text-decoration: line-through;
}
.agent-plan-revision-card__diff-row .diff-arrow {
  color: #909399;
}
.agent-plan-revision-card__diff-row .diff-new {
  color: #e6a23c;
  font-weight: 600;
}
.agent-plan-revision-card__hint {
  font-size: 12px;
  color: #606266;
  margin-bottom: 8px;
}
.agent-plan-revision-card__badges {
  display: inline-flex;
  margin-top: 0;
}
.agent-plan-revision-card__advisory {
  background: #ffffff;
}
.agent-plan-revision-card__actions {
  display: flex;
  gap: 8px;
}
.agent-plan__inherit {
  margin: -2px 0 8px;
  font-size: 12px;
  color: var(--el-text-color-secondary);
}
.agent-plan {
  margin: 8px 0 12px;
  padding: 10px 12px;
  border: 1px solid #e4e7ed;
  border-radius: 8px;
  background: #fafafa;
}
.agent-plan__title {
  font-size: 13px;
  font-weight: 600;
  margin-bottom: 6px;
}
.agent-complete {
  border-color: #b3e19d;
  background: #f0f9eb;
}
.agent-supplement {
  border-color: #a0cfff;
  background: #ecf5ff;
}
.agent-ask {
  border-color: #c6e2ff;
  background: #f5faff;
}
.agent-ask-stepper {
  padding: 12px 14px;
}
.agent-ask-stepper__header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 8px;
}
.agent-ask-stepper__title {
  margin-bottom: 0;
  color: #1f2d3d;
}
.agent-ask-stepper__progress {
  font-size: 11px;
  font-weight: 600;
  color: var(--el-color-primary);
  background: var(--el-color-primary-light-9);
  border: 1px solid var(--el-color-primary-light-7);
  border-radius: 999px;
  padding: 1px 8px;
  flex-shrink: 0;
}
.agent-ask-stepper__steps {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-bottom: 10px;
}
.agent-ask-stepper__step-pill {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 8px;
  border-radius: 999px;
  border: 1px solid #dcdfe6;
  background: #ffffff;
  color: #606266;
  font-size: 11px;
  cursor: pointer;
  transition: all 0.15s ease;
}
.agent-ask-stepper__step-pill:hover {
  border-color: var(--el-color-primary-light-5);
  color: var(--el-color-primary);
}
.agent-ask-stepper__step-pill.is-answered {
  border-color: #b3e19d;
  background: #f0f9eb;
  color: #529b2e;
}
.agent-ask-stepper__step-pill.is-active {
  border-color: var(--el-color-primary);
  background: var(--el-color-primary);
  color: #ffffff;
}
.agent-ask-stepper__step-num {
  font-weight: 600;
}
.agent-ask-stepper__question {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  font-size: 13px;
  font-weight: 600;
  line-height: 1.6;
  color: #303133;
  margin-bottom: 8px;
}
.agent-ask-stepper__multi-tag {
  flex-shrink: 0;
  margin-top: 2px;
}
.agent-ask-stepper__options {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin-bottom: 10px;
}
.agent-ask-stepper__option {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  width: 100%;
  padding: 8px 10px;
  border-radius: 6px;
  border: 1px solid #dcdfe6;
  background: #ffffff;
  text-align: left;
  font-size: 12.5px;
  line-height: 1.5;
  color: #303133;
  cursor: pointer;
  transition: border-color 0.15s ease, background-color 0.15s ease;
}
.agent-ask-stepper__option:hover {
  border-color: var(--el-color-primary-light-5);
  background: #fafcff;
}
.agent-ask-stepper__option.is-selected {
  border-color: var(--el-color-primary);
  background: var(--el-color-primary-light-9);
}
.agent-ask-stepper__option--other {
  border-style: dashed;
  color: #606266;
}
.agent-ask-stepper__indicator {
  width: 14px;
  height: 14px;
  margin-top: 2px;
  border-radius: 50%;
  border: 1.5px solid #c0c4cc;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  background: #ffffff;
}
.agent-ask-stepper__indicator.is-checkbox {
  border-radius: 3px;
}
.agent-ask-stepper__indicator.is-selected {
  border-color: var(--el-color-primary);
  background: var(--el-color-primary);
}
.agent-ask-stepper__indicator:not(.is-checkbox).is-selected::after {
  content: "";
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: #ffffff;
}
.agent-ask-stepper__check {
  color: #ffffff;
  font-size: 10px;
  font-weight: 700;
  line-height: 1;
}
.agent-ask-stepper__option-index {
  font-weight: 600;
  color: #909399;
  flex-shrink: 0;
}
.agent-ask-stepper__option-text {
  flex: 1;
  min-width: 0;
  word-break: break-word;
}
.agent-ask-stepper__rec-tag {
  flex-shrink: 0;
  font-size: 11px;
  font-weight: 600;
  color: #529b2e;
  background: #f0f9eb;
  border: 1px solid #c2e7b0;
  border-radius: 4px;
  padding: 0 5px;
  line-height: 18px;
}
.agent-ask-stepper__custom-input {
  margin-top: 2px;
}
.agent-ask-stepper__footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.agent-ask-stepper__footer-left,
.agent-ask-stepper__footer-right {
  display: flex;
  align-items: center;
  gap: 6px;
}
.agent-plan__pending-block {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px;
  width: 100%;
  padding: 8px 10px;
  border-radius: 6px;
  border: 1px solid #f3d19e;
  background: #fdf6ec;
}
.agent-plan__pending-block-text {
  flex: 1 1 200px;
  font-size: 12px;
  line-height: 1.5;
  color: #b88230;
}
.agent-selection-block {
  margin: 6px 0 8px;
}
.agent-plan__summary {
  font-size: 13px;
  line-height: 1.6;
  white-space: pre-wrap;
  margin-bottom: 6px;
}
.agent-plan__meta {
  font-size: 12px;
  color: #606266;
  margin-bottom: 8px;
}
.agent-plan__section-title {
  font-size: 12px;
  font-weight: 600;
  color: #303133;
  margin: 10px 0 4px;
}
.agent-plan__rationale {
  margin-bottom: 8px;
  padding: 8px 10px;
  border-left: 3px solid #dcdfe6;
  border-radius: 4px;
  background: #fafafa;
}
.agent-plan__rationale-title {
  font-weight: 600;
  margin-bottom: 4px;
}
.agent-plan__rationale-text {
  font-size: 13px;
  line-height: 1.8;
  color: #606266;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.agent-plan__rationale-text.is-collapsed {
  max-height: 180px;
  overflow: hidden;
  mask-image: linear-gradient(to bottom, #000 70%, transparent);
}
.agent-plan__table-note {
  font-size: 12px;
  color: #909399;
  margin: -2px 0 8px;
  line-height: 1.5;
}
.agent-plan__table {
  width: 100%;
  border-collapse: collapse;
  font-size: 12px;
  margin-bottom: 8px;
}
.agent-plan__table th,
.agent-plan__table td {
  border: 1px solid #ebeef5;
  padding: 4px 6px;
  text-align: left;
  vertical-align: top;
}
.agent-plan__table th {
  background: #f5f7fa;
  font-weight: 600;
}
.agent-plan__notes {
  font-size: 12px;
  color: #606266;
  line-height: 1.6;
  margin-bottom: 8px;
}
.agent-plan__actions {
  display: flex;
  gap: 8px;
}
.agent-grounding-badges {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  margin-top: 4px;
}
.agent-grounding-badge {
  height: auto;
  line-height: 1.4;
  padding: 1px 5px;
  font-size: 11px;
}
.agent-advisory-card {
  margin: 8px 0 10px;
  padding: 8px 10px;
  border-radius: 6px;
  border: 1px solid #f3d19e;
  background: #fdf6ec;
  font-size: 12px;
}
.agent-advisory-card__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 6px;
}
.agent-advisory-card__title {
  font-weight: 600;
  color: #b88230;
}
.agent-advisory-card__sub {
  font-size: 11px;
  color: #909399;
}
.agent-advisory-card__list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.agent-advisory-card__item {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  line-height: 1.5;
  color: #606266;
}
.agent-advisory-card__tag {
  flex-shrink: 0;
  margin-top: 1px;
}
.agent-advisory-card__msg {
  word-break: break-word;
}
.agent-plan__hint {
  font-size: 12px;
  color: #909399;
  margin-top: 6px;
}
.agent-error {
  margin: 0 0 8px;
  padding: 6px 8px;
  border-radius: 6px;
  font-size: 12px;
  color: var(--el-color-danger);
  background: var(--el-color-danger-light-9);
}
.agent-compose {
  border-top: 1px solid var(--el-border-color-lighter);
  padding-top: 10px;
}
.agent-compose__actions {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-top: 8px;
}
.agent-hint {
  font-size: 12px;
  color: var(--el-text-color-secondary);
}
.agent-plan--confirmed {
  border-color: #d9ecff;
  background: #f8fbff;
}
.agent-plan__head-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 6px;
}
.agent-plan__head-row .agent-plan__title {
  margin-bottom: 0;
}
.agent-plan__collapsed-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 4px;
}
.agent-starter-head__right {
  display: flex;
  align-items: center;
  gap: 6px;
}
.agent-confirmed-plan__actions {
  display: flex;
  align-items: center;
  gap: 4px;
  flex-shrink: 0;
}
.agent-confirmed-plan {
  margin-bottom: 8px;
  border: 1px solid #d9ecff;
  border-radius: 8px;
  background: #f5f9ff;
  overflow: hidden;
  flex-shrink: 0;
}
.agent-confirmed-plan__bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 6px 10px;
}
.agent-confirmed-plan__title {
  display: flex;
  flex-direction: column;
  gap: 2px;
  font-size: 12px;
  font-weight: 600;
  color: #303133;
  min-width: 0;
}
.agent-confirmed-plan__origin {
  font-size: 11px;
  font-weight: 400;
  color: #606266;
}
.agent-confirmed-plan__body {
  padding: 8px 10px 10px;
  border-top: 1px dashed #c6e2ff;
  background: #ffffff;
  max-height: 280px;
  overflow-y: auto;
}
.agent-cross-family-alert {
  margin-bottom: 8px;
  flex-shrink: 0;
}
.agent-working-targets {
  margin-bottom: 8px;
  padding: 8px 10px;
  border: 1px solid #b3d8ff;
  border-radius: 8px;
  background: #ecf5ff;
  flex-shrink: 0;
}
.agent-working-targets__title {
  font-size: 12px;
  font-weight: 600;
  color: #303133;
  margin-bottom: 6px;
}
.agent-working-targets__chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.agent-basis-chip-btn {
  padding: 0;
  border: none;
  background: transparent;
  cursor: pointer;
}
.agent-catalog-empty {
  padding: 20px 14px;
  border: 1px dashed #c6e2ff;
  border-radius: 10px;
  background: #f5f9ff;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 10px;
}
.agent-catalog-empty__title {
  font-size: 14px;
  font-weight: 600;
  color: #303133;
}
.agent-catalog-empty__tags {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.agent-catalog-empty__desc {
  font-size: 12px;
  color: #606266;
  line-height: 1.5;
}
.agent-catalog-empty__actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
.agent-basis-link-btn {
  display: inline-flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 4px;
  padding: 2px 4px;
  margin: -2px -4px;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: #409eff;
  font-size: inherit;
  text-align: left;
  cursor: pointer;
}
.agent-basis-link-btn:hover {
  background: #ecf5ff;
}
.agent-source-tag {
  flex-shrink: 0;
}
.agent-constraint-warning-tag {
  margin-top: 4px;
  white-space: normal;
  height: auto;
  line-height: 1.3;
  padding: 2px 6px;
}
.constraint-detail-warning {
  padding: 6px 10px;
  border-radius: 6px;
  background: #fdf6ec;
  border: 1px solid #f5dab1;
  color: #b88230;
  font-size: 12px;
}
.constraint-detail-url-row {
  margin-bottom: 6px;
}
.constraint-detail-url {
  color: #409eff;
  font-size: 12px;
  text-decoration: underline;
  word-break: break-all;
}
.agent-tool-log__summary {
  font-weight: 400;
  color: #606266;
}
.agent-starter-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
  margin-bottom: 6px;
}
.agent-overused-alert {
  margin: 8px 0;
}
.agent-starter-groups {
  display: flex;
  flex-direction: column;
  gap: 10px;
  margin-top: 8px;
}
.agent-starter-group {
  border: 1px solid #ebeef5;
  border-radius: 6px;
  padding: 6px 8px;
  background: #fafafa;
}
.agent-starter-group__title {
  font-size: 11.5px;
  font-weight: 600;
  color: #606266;
  margin-bottom: 6px;
}
.agent-starter-food-row {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 4px 0;
  border-top: 1px dashed #ebeef5;
}
.agent-starter-food-row:first-of-type {
  border-top: none;
}
.agent-starter-food-main {
  flex: 1;
  min-width: 0;
}
.agent-starter-food-top {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
}
.agent-starter-food-name {
  font-weight: 500;
  color: #303133;
  font-size: 12.5px;
}
.agent-starter-usage,
.agent-starter-status {
  font-size: 11px;
  color: #909399;
}
.agent-starter-food-reason {
  font-size: 11.5px;
  color: #606266;
  margin-top: 2px;
  line-height: 1.4;
}
.constraint-detail-body {
  display: flex;
  flex-direction: column;
  gap: 12px;
  font-size: 13px;
}
.constraint-detail-row {
  display: flex;
  align-items: baseline;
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
.constraint-detail-section__title {
  font-weight: 600;
  margin-bottom: 4px;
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
.agent-docked__header--sub {
  padding: 6px 12px;
  min-height: 0;
  background: #fafbfc;
}
.agent-header__merge {
  margin-left: auto;
}
.agent-compact-context {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin: 8px 12px 0;
  padding: 6px 10px;
  border-radius: 6px;
  background: #f5f7fa;
  border: 1px solid #e4e7ed;
  font-size: 12px;
  flex-shrink: 0;
}
.agent-compact-context__main {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 5px;
  min-width: 0;
  flex: 1;
}
.agent-compact-context__mode {
  font-weight: 600;
  flex-shrink: 0;
}
.agent-compact-context__mode.is-routine {
  color: #67c23a;
}
.agent-compact-context__mode.is-special {
  color: #e6a23c;
}
.agent-compact-context__sep {
  color: #c0c4cc;
}
.agent-compact-context__tax {
  color: #303133;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  max-width: 150px;
}
.agent-compact-context__count {
  flex-shrink: 0;
}
.agent-compact-context__actions {
  display: flex;
  align-items: center;
  gap: 2px;
  flex-shrink: 0;
}
</style>
