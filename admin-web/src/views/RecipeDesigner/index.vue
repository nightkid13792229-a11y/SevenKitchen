<template>
  <div class="recipe-designer-list">
    <div class="page-header">
      <div>
        <h2>食谱&amp;设计</h2>
        <p class="subtitle">管理产品线食谱与订单定制配方，一站掌握阶段完成度、资料缺项与上线状态</p>
      </div>
      <div class="header-actions">
        <el-button
          v-if="filters.mode === 'CATALOG' || pendingReferenceDogId"
          type="primary"
          :icon="Plus"
          :loading="creating"
          @click="createSeries"
        >
          新建食谱
        </el-button>
      </div>
    </div>

    <!-- 从定制订单进来时显示本单进度 -->
    <el-alert
      v-if="multiOrderProgress"
      class="multi-order-progress-alert"
      type="info"
      :closable="false"
      show-icon
    >
      <template #title>
        本单共 {{ multiOrderProgress.quantity }} 份，已设计 {{ multiOrderProgress.designed }} 份
      </template>
      <div class="multi-order-progress-note">
        {{ multiOrderProgress.quantity - multiOrderProgress.designed > 0
          ? `还差 ${multiOrderProgress.quantity - multiOrderProgress.designed} 份，设计完成后回订单页一次性交付。`
          : '已设计齐全，可以回订单页一次性交付。' }}
      </div>
    </el-alert>

    <!-- 顾客健康信息变更提醒 -->
    <el-alert
      v-if="healthUpdates.length > 0"
      class="health-update-alert"
      type="warning"
      :closable="false"
      show-icon
    >
      <template #title>
        最近 {{ HEALTH_UPDATE_DAYS }} 天有 {{ healthUpdates.length }} 只正在设计的狗狗改了健康信息
      </template>
      <div class="health-update-list">
        <div
          v-for="item in healthUpdates"
          :key="item.dogId"
          class="health-update-item"
        >
          <span class="health-update-item__name">{{ item.dogName || '未命名' }}</span>
          <span class="health-update-item__time">{{ formatUpdateTime(item.updatedAt) }}</span>
          <el-button link type="primary" size="small" @click="openDogHealth(item.dogId)">
            看健康档案
          </el-button>
        </div>
      </div>
      <div class="health-update-note">
        过敏信息变了会直接影响配方能不能用，建议先核对再继续设计。
      </div>
    </el-alert>

    <!-- 管理员待办汇总栏（商城产品线 + 按系列视角下显示） -->
    <section
      v-if="filters.tab === 'CATALOG' && viewMode === 'SERIES' && summary"
      class="kpi-grid"
    >
      <button
        v-for="kpi in kpiCards"
        :key="kpi.key"
        type="button"
        class="kpi-card"
        :class="{ 'is-active': activeKpiKey === kpi.key }"
        @click="applyKpiFilter(kpi.key)"
      >
        <div class="kpi-card__top">
          <span class="kpi-card__label">
            <span class="kpi-dot" :class="`kpi-dot--${kpi.dot}`" />
            {{ kpi.label }}
          </span>
          <span class="kpi-card__count">{{ kpi.count }}</span>
        </div>
        <div class="kpi-card__sub" :title="kpi.sub">{{ kpi.sub }}</div>
      </button>
    </section>

    <el-card shadow="never" class="list-card">
      <!-- 第一层：三类业务大类页签 + 按系列/按需求分类视角切换 -->
      <template #header>
        <div class="top-tabs-row">
          <div class="business-tabs" role="tablist">
            <button
              v-for="tab in businessTabs"
              :key="tab.value"
              type="button"
              role="tab"
              class="business-tab"
              :class="{ 'is-active': filters.tab === tab.value }"
              @click="onTabChange(tab.value)"
            >
              <span>{{ tab.label }}</span>
              <span v-if="typeof tab.count === 'number'" class="business-tab__badge">
                {{ tab.count }}
              </span>
            </button>
          </div>

          <div class="top-tabs-right">
            <el-radio-group
              v-if="showTaxonomyStatusFilter"
              v-model="filters.status"
              size="small"
              @change="onStatusFilterChange"
            >
              <el-radio-button
                v-for="option in statusFilterOptions"
                :key="option.label"
                :value="option.value"
              >{{ option.label }}</el-radio-button>
            </el-radio-group>

            <el-radio-group v-model="viewMode" size="small">
              <el-radio-button value="SERIES">按系列</el-radio-button>
              <el-radio-button value="TAXONOMY">按需求分类</el-radio-button>
            </el-radio-group>
          </div>
        </div>
      </template>

      <!-- 按需求分类视角：自动隐藏仅对「按系列」有效的搜索、排序与表格切换 -->
      <CatalogPanoramaView
        v-if="viewMode === 'TAXONOMY' && filters.mode === 'CATALOG'"
        :design-mode="filters.mode"
        :status="filters.status"
        @sub-view-change="onPanoramaSubViewChange"
      />
      <TaxonomyView
        v-else-if="viewMode === 'TAXONOMY'"
        :design-mode="filters.mode"
        :status="filters.status"
      />

      <template v-if="viewMode === 'SERIES'">
        <!-- 第二层：仅在「按系列」视角显示的精简工具条 -->
        <div class="series-toolbar">
          <div class="series-toolbar__left">
            <el-input
              v-model="filters.search"
              class="series-search"
              size="small"
              placeholder="搜索系列名称 / 原料 / 参考爱犬"
              clearable
            >
              <template #prefix>
                <el-icon><Search /></el-icon>
              </template>
            </el-input>

            <el-select
              v-if="filters.tab === 'CATALOG'"
              v-model="filters.taxonomyNodeId"
              size="small"
              clearable
              filterable
              placeholder="全部需求归类"
              class="toolbar-select"
              @change="onToolbarFilterChange"
            >
              <el-option label="全部需求归类" value="" />
              <el-option label="未归类" value="UNCLASSIFIED" />
              <el-option-group
                v-for="group in taxonomyFilterGroups"
                :key="group.kindId"
                :label="group.kindName"
              >
                <el-option
                  v-for="opt in group.options"
                  :key="opt.id"
                  :label="opt.label"
                  :value="opt.id"
                />
              </el-option-group>
            </el-select>

            <el-select
              v-if="filters.tab === 'CATALOG'"
              v-model="filters.issueFilter"
              size="small"
              clearable
              placeholder="全部完整度"
              class="toolbar-select"
              @change="onIssueFilterChange"
            >
              <el-option label="全部完整度" value="" />
              <el-option label="有修改/草稿待发" value="PENDING_UPDATE" />
              <el-option label="需补全资料（汇总）" value="NEEDS_FIX" />
              <el-option label="缺封面图" value="NO_COVER" />
              <el-option label="未归类" value="UNCLASSIFIED" />
              <el-option label="待改名" value="TEMP_NAME" />
            </el-select>

            <el-select
              v-model="filters.sortBy"
              size="small"
              class="toolbar-select toolbar-select--sort"
              @change="onToolbarFilterChange"
            >
              <el-option label="排序：最近更新" value="UPDATED_DESC" />
              <el-option label="排序：已发布阶段（少→多）" value="STAGES_ASC" />
              <el-option label="排序：已发布阶段（多→少）" value="STAGES_DESC" />
              <el-option label="排序：最近创建" value="CREATED_DESC" />
            </el-select>

            <el-button
              v-if="hasActiveSeriesFilters"
              size="small"
              link
              type="primary"
              @click="resetSeriesFilters"
            >
              重置筛选
            </el-button>
          </div>

          <div class="series-toolbar__right">
            <span class="result-count">共 {{ seriesTotal }} 条</span>
            <el-radio-group v-model="filters.layout" size="small">
              <el-radio-button value="CARD">卡片</el-radio-button>
              <el-radio-button value="TABLE">表格巡检</el-radio-button>
            </el-radio-group>
          </div>
        </div>

        <!-- 批量操作浮条（表格视图勾选后出现） -->
        <div
          v-if="filters.layout === 'TABLE' && selectedSeriesIds.length > 0"
          class="batch-action-bar"
        >
          <div class="batch-action-bar__left">
            <span>已勾选 <strong>{{ selectedSeriesIds.length }}</strong> 条食谱</span>
            <el-button size="small" link type="primary" @click="clearTableSelection">
              取消选择
            </el-button>
          </div>
          <div class="batch-action-bar__right">
            <el-button
              v-if="filters.tab === 'CATALOG'"
              size="small"
              @click="openBatchClassifyDialog"
            >
              批量归类
            </el-button>
            <el-button
              v-if="isAdmin && filters.tab !== 'ORDER'"
              size="small"
              type="danger"
              plain
              :loading="cleaningEmptyDrafts"
              @click="handleBatchCleanEmptyDrafts"
            >
              批量清理空草稿
            </el-button>
          </div>
        </div>

        <!-- 顶部生命阶段图例（单行替代原卡片上重复 24 遍的提示） -->
        <div class="stage-legend-bar">
          <div class="stage-legend-items">
            <span class="legend-title">生命阶段图例：</span>
            <span class="legend-item">
              <span class="legend-swatch legend-swatch--published" />已发布（线上一致）
            </span>
            <span class="legend-item">
              <span class="legend-swatch legend-swatch--pending" />有修改待重发
            </span>
            <span class="legend-item">
              <span class="legend-swatch legend-swatch--draft" />设计草稿
            </span>
            <span class="legend-item">
              <span class="legend-swatch legend-swatch--blank" />空白未设计
            </span>
          </div>
          <span class="legend-tip">点击任意阶段进入设计 · 悬停阶段可复制原料</span>
        </div>

        <el-empty
          v-if="loading && series.length === 0"
          description="加载中…"
        />
        <el-empty
          v-else-if="!loading && series.length === 0"
          :description="emptyDescription"
        />

        <!-- 卡片视图：大屏最多 3 列，无截断阶段短名 + 封面缩略图 + 归类标签 -->
        <div
          v-else-if="filters.layout === 'CARD'"
          v-loading="loading"
          class="series-grid"
        >
          <article v-for="card in series" :key="card.id" class="series-card">
            <div class="series-card__top">
              <!-- 左侧封面缩略图 / 私人定制标识 -->
              <div
                v-if="filters.tab === 'PRIVATE' || card.businessStatus === 'PRIVATE_CUSTOM'"
                class="series-thumb series-thumb--private"
                title="历史私人定制"
              >
                🐶
              </div>
              <div
                v-else-if="card.coverImageUrl"
                class="series-thumb series-thumb--image"
                @click="handleCardTitleClick(card)"
              >
                <img :src="card.coverImageUrl" :alt="card.name" loading="lazy" />
              </div>
              <div
                v-else
                class="series-thumb series-thumb--empty"
                title="尚未设置封面图"
                @click="handleCardTitleClick(card)"
              >
                <el-icon class="thumb-empty-icon"><Picture /></el-icon>
                <span>缺封面</span>
              </div>

              <!-- 右侧标题 + 状态 + 标签 -->
              <div class="series-card__info">
                <div class="series-card-head">
                  <button
                    type="button"
                    class="series-name-btn"
                    :title="card.name"
                    @click="handleCardTitleClick(card)"
                  >
                    {{ card.name }}
                  </button>
                  <el-tag
                    size="small"
                    :type="cardStatusTag(card).type"
                    effect="light"
                    class="status-pill"
                  >
                    {{ cardStatusTag(card).label }}
                  </el-tag>
                </div>

                <div class="series-tags-row">
                  <el-tag
                    v-if="isTemporarySeriesName(card.name)"
                    size="small"
                    type="warning"
                    effect="plain"
                  >
                    待改名
                  </el-tag>
                  <template v-if="filters.tab === 'CATALOG'">
                    <el-tag
                      v-for="tag in (card.taxonomyTags ?? []).slice(0, 3)"
                      :key="tag.nodeId"
                      size="small"
                      :type="tag.kindCode === 'MAIN_PROTEIN' ? 'info' : 'primary'"
                      effect="plain"
                    >
                      {{ tag.nodeName }}
                    </el-tag>
                    <el-tag
                      v-if="(card.taxonomyTags?.length ?? 0) === 0"
                      size="small"
                      type="warning"
                      effect="plain"
                    >
                      未归类
                    </el-tag>
                  </template>
                  <span v-if="card.referenceDogName" class="dog-chip">🐶 {{ card.referenceDogName }}</span>
                  <el-tag
                    v-if="card.hasClinicalPlan"
                    size="small"
                    type="danger"
                    effect="light"
                  >
                    含特殊营养目标
                  </el-tag>
                  <el-tag
                    v-if="(card.designedStageCount ?? 0) > 0"
                    size="small"
                    :type="(card.compliantStageCount ?? 0) >= (card.designedStageCount ?? 0) ? 'success' : 'warning'"
                    effect="plain"
                  >
                    {{ (card.compliantStageCount ?? 0) >= (card.designedStageCount ?? 0) ? '营养全达标' : `达标 ${card.compliantStageCount ?? 0}/${card.designedStageCount}` }}
                  </el-tag>
                  <span
                    v-if="historicalDogNames(card)"
                    class="dog-chip muted"
                    :title="`历史参考犬：${historicalDogNames(card)}`"
                  >
                    曾参考：{{ historicalDogNames(card) }}
                  </span>
                </div>

                <div
                  v-if="card.coreFoodsSummary && card.coreFoodsSummary.length > 0"
                  class="series-core-foods"
                  :title="`核心天然食材：${card.coreFoodsSummary.join('、')}`"
                >
                  主食材：{{ card.coreFoodsSummary.join('、') }}
                </div>

                <div v-if="filters.mode === 'ORDER'" class="order-meta">
                  <el-tag size="small" type="success" effect="plain">订单定制</el-tag>
                  <span v-if="card.orderNo">订单 {{ card.orderNo }}</span>
                  <span v-if="card.orderDogName">🐶 {{ card.orderDogName }}</span>
                  <span v-if="card.orderQuantity">共 {{ card.orderQuantity }} 份</span>
                  <span v-if="card.orderStatus">· {{ orderStatusLabel(card.orderStatus) }}</span>
                </div>
              </div>
            </div>

            <!-- 中部：通用/私人定制展示 5 个生命阶段；订单定制单份只对应 1 个阶段，不展示空白阶段格避免误建孤儿草稿 -->
            <div v-if="filters.mode !== 'ORDER'" class="stage-grid">
              <div
                v-for="stage in card.stages"
                :key="stage.lifeStage"
                class="stage-cell stage-clickable"
                :class="stageCellClass(stage)"
                :title="`${stage.label}（${stageVisual(stage).statusText}）— 点击进入设计`"
                @click="openStage(card, stage)"
              >
                <span class="stage-hover-guard" @click.stop>
                  <el-dropdown
                    trigger="click"
                    @command="(cmd: string) => handleStageCommand(cmd, card, stage)"
                  >
                    <button
                      type="button"
                      class="stage-copy-trigger"
                      title="复制原料 / 复制为新系列"
                    >
                      <el-icon><CopyDocument /></el-icon>
                    </button>
                    <template #dropdown>
                      <el-dropdown-menu>
                        <el-dropdown-item command="copyItems">复制其他阶段原料</el-dropdown-item>
                        <el-dropdown-item command="duplicateStage">复制为新食谱系列</el-dropdown-item>
                      </el-dropdown-menu>
                    </template>
                  </el-dropdown>
                </span>
                <div class="stage-label">{{ getStageShortLabel(stage) }}</div>
                <div class="stage-status-line">
                  <span class="stage-dot" :class="`stage-dot--${stageVisual(stage).state.toLowerCase()}`" />
                  <span>{{ stageVisual(stage).statusText }}</span>
                </div>
              </div>
            </div>
            <div v-else class="order-stage-summary">
              <template v-for="activeStage in getOrderActiveStages(card)" :key="activeStage.lifeStage">
                <el-tag size="small" type="info" effect="plain">
                  适用阶段：{{ activeStage.label }}（{{ stageVisual(activeStage).statusText }}）
                </el-tag>
              </template>
              <span v-if="getOrderActiveStages(card).length === 0" class="order-stage-summary__empty">
                请进入本单工作台查看并管理本单槽位
              </span>
            </div>

            <!-- 底部：真实状态摘要 + 主按钮 + 更多菜单 -->
            <div class="series-card__footer">
              <div class="series-footer-meta">
                <div
                  class="series-note"
                  :class="`series-note--${cardStatusNote(card).tone}`"
                  :title="cardStatusNote(card).text"
                >
                  {{ cardStatusNote(card).text }}
                </div>
                <div class="series-submeta">
                  <span v-if="filters.tab === 'CATALOG'">已发布 {{ stageProgressLabel(card) }} 阶段 · </span>
                  <span>更新于 {{ formatTime(card.updatedAt) }}</span>
                </div>
              </div>

              <div v-if="filters.mode === 'ORDER'" class="series-card-actions">
                <el-button
                  v-if="card.orderNo"
                  size="small"
                  type="primary"
                  plain
                  @click="openOrderWorkspace(card)"
                >
                  本单工作台
                </el-button>
                <el-button
                  size="small"
                  type="primary"
                  @click="openOrderCardEditor(card)"
                >
                  进入编辑
                </el-button>
              </div>
              <div v-else class="series-card-actions">
                <el-button
                  size="small"
                  :type="primaryAction(card).buttonType"
                  :plain="primaryAction(card).plain"
                  @click="handlePrimaryAction(card)"
                >
                  {{ primaryAction(card).label }}
                </el-button>
                <el-dropdown
                  trigger="click"
                  @command="(cmd: string) => handleCardCommand(cmd, card)"
                >
                  <el-button size="small" text :icon="MoreFilled" class="card-more-btn" title="更多操作" />
                  <template #dropdown>
                    <el-dropdown-menu>
                      <el-dropdown-item command="duplicate">
                        {{ filters.tab === 'PRIVATE' ? '复制为通用产品线' : '复制整个系列' }}
                      </el-dropdown-item>
                      <el-dropdown-item v-if="filters.tab === 'CATALOG'" command="classify">
                        快速设置归类
                      </el-dropdown-item>
                      <el-dropdown-item
                        v-if="isAdmin && filters.tab === 'CATALOG' && card.businessStatus === 'PUBLIC'"
                        command="unpublish"
                      >
                        <span class="dropdown-warn-text">下架该系列</span>
                      </el-dropdown-item>
                      <el-dropdown-item v-if="isAdmin" divided command="delete">
                        <span class="dropdown-danger-text">删除系列</span>
                      </el-dropdown-item>
                    </el-dropdown-menu>
                  </template>
                </el-dropdown>
              </div>
            </div>
          </article>
        </div>

        <!-- 表格巡检视图：适合管理员横向对比 + 多选批量处理 -->
        <div v-else v-loading="loading" class="series-table-wrap">
          <el-table
            ref="tableRef"
            :data="series"
            row-key="id"
            size="small"
            class="series-table"
            @selection-change="handleTableSelectionChange"
          >
            <el-table-column type="selection" width="42" />

            <el-table-column label="食谱系列" min-width="230">
              <template #default="{ row }">
                <div class="table-series-cell">
                  <div
                    v-if="filters.tab === 'PRIVATE' || row.businessStatus === 'PRIVATE_CUSTOM'"
                    class="table-thumb table-thumb--private"
                  >
                    🐶
                  </div>
                  <img
                    v-else-if="row.coverImageUrl"
                    :src="row.coverImageUrl"
                    :alt="row.name"
                    class="table-thumb table-thumb--img"
                    @click="handleCardTitleClick(row)"
                  />
                  <div v-else class="table-thumb table-thumb--empty" @click="handleCardTitleClick(row)">
                    缺图
                  </div>
                  <div class="table-series-text">
                    <button
                      type="button"
                      class="table-name-btn"
                      :title="row.name"
                      @click="handleCardTitleClick(row)"
                    >
                      {{ row.name }}
                    </button>
                    <div class="table-series-sub">
                      <span v-if="isTemporarySeriesName(row.name)" class="sub-warn">待改名</span>
                      <span v-if="row.referenceDogName">🐶 {{ row.referenceDogName }}</span>
                      <span v-if="filters.mode === 'ORDER' && row.orderNo">
                        订单 {{ row.orderNo }} · {{ orderStatusLabel(row.orderStatus) }}
                      </span>
                    </div>
                  </div>
                </div>
              </template>
            </el-table-column>

            <el-table-column label="状态" width="104">
              <template #default="{ row }">
                <el-tag size="small" :type="cardStatusTag(row).type" effect="light">
                  {{ cardStatusTag(row).label }}
                </el-tag>
              </template>
            </el-table-column>

            <el-table-column v-if="filters.tab === 'CATALOG'" label="主蛋白 / 归类" min-width="150">
              <template #default="{ row }">
                <div class="table-tags">
                  <el-tag
                    v-for="tag in (row.taxonomyTags ?? []).slice(0, 3)"
                    :key="tag.nodeId"
                    size="small"
                    :type="tag.kindCode === 'MAIN_PROTEIN' ? 'info' : 'primary'"
                    effect="plain"
                  >
                    {{ tag.nodeName }}
                  </el-tag>
                  <el-tag
                    v-if="(row.taxonomyTags?.length ?? 0) === 0"
                    size="small"
                    type="warning"
                    effect="plain"
                  >
                    未归类
                  </el-tag>
                </div>
              </template>
            </el-table-column>

            <el-table-column v-if="filters.mode !== 'ORDER'" label="5 阶段状态（点击进编辑）" min-width="255">
              <template #default="{ row }">
                <div class="table-stages">
                  <button
                    v-for="stage in row.stages"
                    :key="stage.lifeStage"
                    type="button"
                    class="table-stage-chip"
                    :class="stageCellClass(stage)"
                    :title="`${stage.label}：${stageVisual(stage).statusText}`"
                    @click="openStage(row, stage)"
                  >
                    {{ getStageTableLabel(stage) }}
                  </button>
                </div>
              </template>
            </el-table-column>
            <el-table-column v-else label="适用阶段" min-width="170">
              <template #default="{ row }">
                <div class="table-tags">
                  <el-tag
                    v-for="stage in getOrderActiveStages(row)"
                    :key="stage.lifeStage"
                    size="small"
                    type="info"
                    effect="plain"
                  >
                    {{ stage.label }}
                  </el-tag>
                </div>
              </template>
            </el-table-column>

            <el-table-column label="待处理提醒" min-width="175">
              <template #default="{ row }">
                <span
                  class="series-note"
                  :class="`series-note--${cardStatusNote(row).tone}`"
                >
                  {{ cardStatusNote(row).text }}
                </span>
              </template>
            </el-table-column>

            <el-table-column label="最近更新" width="100">
              <template #default="{ row }">
                <span class="updated-at">{{ formatTime(row.updatedAt) }}</span>
              </template>
            </el-table-column>

            <el-table-column label="操作" width="165" align="right" fixed="right">
              <template #default="{ row }">
                <div v-if="filters.mode === 'ORDER'" class="table-actions">
                  <el-button
                    v-if="row.orderNo"
                    size="small"
                    type="primary"
                    plain
                    @click="openOrderWorkspace(row)"
                  >
                    本单工作台
                  </el-button>
                  <el-button
                    size="small"
                    type="primary"
                    @click="openOrderCardEditor(row)"
                  >
                    编辑
                  </el-button>
                </div>
                <div v-else class="table-actions">
                  <el-button
                    size="small"
                    :type="primaryAction(row).buttonType"
                    :plain="primaryAction(row).plain"
                    @click="handlePrimaryAction(row)"
                  >
                    {{ primaryAction(row).label }}
                  </el-button>
                  <el-dropdown
                    trigger="click"
                    @command="(cmd: string) => handleCardCommand(cmd, row)"
                  >
                    <el-button size="small" text :icon="MoreFilled" class="card-more-btn" />
                    <template #dropdown>
                      <el-dropdown-menu>
                        <el-dropdown-item command="duplicate">
                          {{ filters.tab === 'PRIVATE' ? '复制为通用产品线' : '复制整个系列' }}
                        </el-dropdown-item>
                        <el-dropdown-item v-if="filters.tab === 'CATALOG'" command="classify">
                          快速设置归类
                        </el-dropdown-item>
                        <el-dropdown-item
                          v-if="isAdmin && filters.tab === 'CATALOG' && row.businessStatus === 'PUBLIC'"
                          command="unpublish"
                        >
                          <span class="dropdown-warn-text">下架该系列</span>
                        </el-dropdown-item>
                        <el-dropdown-item v-if="isAdmin" divided command="delete">
                          <span class="dropdown-danger-text">删除系列</span>
                        </el-dropdown-item>
                      </el-dropdown-menu>
                    </template>
                  </el-dropdown>
                </div>
              </template>
            </el-table-column>
          </el-table>
        </div>

        <div
          v-if="seriesTotal > SERIES_PAGE_SIZE"
          class="series-pagination"
        >
          <el-pagination
            background
            layout="prev, pager, next, total"
            :total="seriesTotal"
            :page-size="SERIES_PAGE_SIZE"
            :current-page="filters.page"
            @current-change="handleSeriesPageChange"
          />
        </div>
      </template>
    </el-card>

    <!-- 防误删双重保护弹窗 -->
    <el-dialog
      v-model="deleteDialogVisible"
      :title="deleteTargetIsPublic ? '已上架系列不可直接删除' : '确认删除食谱系列'"
      width="460px"
      destroy-on-close
    >
      <template v-if="deleteTargetCard">
        <div v-if="deleteTargetIsPublic" class="delete-public-guard">
          <p class="dialog-lead">
            <strong>「{{ deleteTargetCard.name }}」</strong>当前正在顾客端上架销售。为防止误删在售商品，请先在「发布管理」中下架该系列，再执行删除。
          </p>
        </div>
        <div v-else class="delete-confirm-body">
          <p class="dialog-lead">
            删除系列 <strong>「{{ deleteTargetCard.name }}」</strong>将同时清空其下所有未发布草稿，且无法恢复。
          </p>
          <p class="delete-input-label">
            请输入完整系列名称 <strong>{{ deleteTargetCard.name }}</strong> 以解锁删除：
          </p>
          <el-input
            v-model="deleteConfirmInput"
            :placeholder="`请输入「${deleteTargetCard.name}」`"
            clearable
          />
        </div>
      </template>
      <template #footer>
        <el-button @click="deleteDialogVisible = false">取消</el-button>
        <el-button
          v-if="deleteTargetIsPublic"
          type="primary"
          @click="goToUnpublishFromDelete"
        >
          去发布管理下架
        </el-button>
        <el-button
          v-else
          type="danger"
          :disabled="!canConfirmDelete"
          :loading="deletingSeries"
          @click="confirmDeleteSeries"
        >
          确认删除
        </el-button>
      </template>
    </el-dialog>

    <!-- 复制其他阶段原料：选择来源阶段 -->
    <el-dialog v-model="copyItemsDialogVisible" title="复制其他阶段原料" width="460px">
      <div v-if="copySourceStages.length === 0" class="form-tip">
        暂无可复制的来源阶段（其他阶段还没有草稿/原料）
      </div>
      <el-radio-group
        v-else
        v-model="copySourceLifeStage"
        class="copy-source-group"
      >
        <el-radio
          v-for="stage in copySourceStages"
          :key="stage.lifeStage"
          :value="stage.lifeStage"
        >
          {{ stage.label }}
        </el-radio>
      </el-radio-group>
      <div class="form-tip">
        将把来源阶段的全部原料（含用量与排序）复制到「{{ copyTargetStageLabel }}」，
        并覆盖该阶段已有的原料；复制后直接打开该阶段编辑器
      </div>
      <template #footer>
        <el-button @click="copyItemsDialogVisible = false">取消</el-button>
        <el-button type="primary" :loading="copyingItems" @click="confirmCopyItems">复制并打开</el-button>
      </template>
    </el-dialog>

    <!-- 快速归类 / 批量归类弹窗 -->
    <TaxonomyClassifyDialog
      v-model="classifyDialogVisible"
      :series-ids="classifySeriesIds"
      :series-name="classifySeriesName"
      :kinds="taxonomyKinds"
      :initial-node-ids="classifyInitialNodeIds"
      @saved="handleClassifySaved"
    />

    <!-- 系列发布抽屉 -->
    <SeriesReleaseDrawer
      v-model="releaseDrawerVisible"
      :series-id="releaseDrawerSeriesId"
      :series-name="releaseDrawerSeriesName"
      @released="handleSeriesReleased"
      @updated="handleSeriesUpdated"
      @saved="handleSeriesUpdated"
      @design-stage="handleDesignStage"
    />
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ElMessage, ElMessageBox } from 'element-plus'
import { CopyDocument, MoreFilled, Picture, Plus, Search } from '@element-plus/icons-vue'
import { recipeDesignerApi } from '@/api/recipeDesigner'
import { recipeTaxonomyApi } from '@/api/recipeTaxonomy'
import { resolveCopySourceStages } from '@/utils/recipeDesigner/copySourceStages'
import { useFilterQueryState } from '@/composables/useFilterQueryState'
import { resolveDogScenarioFromDetail } from '@/utils/recipeDesigner/dogScenario'
import {
  buildTemporarySeriesName,
  isTemporarySeriesName
} from '@/utils/recipeDesigner/seriesName'
import { markFreshCreatedSeries } from '@/utils/recipeDesigner/freshSeriesDiscard'
import {
  buildSeriesStatusNote,
  buildTaxonomyFilterGroups,
  getStageShortLabel,
  getStageTableLabel,
  LIFE_STAGE_TO_SCENARIO,
  resolveSeriesPrimaryAction,
  resolveStageVisualState,
  type SeriesTabKey
} from '@/utils/recipeDesigner/seriesListDisplay'
import { dogApi } from '@/api/dogs'
import { customRecipeApi } from '@/api/customRecipe'
import { orderRecipeDesignApi } from '@/api/orderRecipeDesign'
import { useIsAdmin } from '@/composables/useAdminRole'
import SeriesReleaseDrawer from './components/SeriesReleaseDrawer.vue'
import TaxonomyClassifyDialog from './components/TaxonomyClassifyDialog.vue'
import TaxonomyView from './components/TaxonomyView.vue'
import CatalogPanoramaView from './components/CatalogPanoramaView.vue'
import {
  type FediafDogScenario,
  type RecipeDesignerSeriesCard,
  type RecipeDesignerSeriesIssueFilter,
  type RecipeDesignerSeriesListSummary,
  type RecipeDesignerSeriesSortBy,
  type RecipeDesignerSeriesStage,
  type RecipeDesignerSeriesStatusFilter,
  type TaxonomyKindView
} from '@/types/recipeDesigner'

const router = useRouter()
const route = useRoute()
const isAdmin = useIsAdmin()

/** 从定制订单进入时的“共 N 份 / 已设计 X 份”进度 */
const multiOrderProgress = ref<{
  orderId: string
  quantity: number
  designed: number
} | null>(null)

/** 从定制单进入时，后续跳编辑器也要带上 orderId，用来锁定参考爱犬 */
const entryOrderId = ref('')

const loading = ref(false)
const creating = ref(false)
const series = ref<RecipeDesignerSeriesCard[]>([])
const summary = ref<RecipeDesignerSeriesListSummary | null>(null)
const taxonomyKinds = ref<TaxonomyKindView[]>([])

/** 产品线 / 订单定制模式配置（供业务切换及回归契约对齐） */
const designModeOptions = [
  { value: 'CATALOG' as const, label: '商城产品线' },
  { value: 'ORDER' as const, label: '订单定制食谱' }
]

/** 状态筛选项（在「按需求分类 → 树形维护」下沿用） */
const statusFilterOptions: Array<{
  value: RecipeDesignerSeriesStatusFilter | undefined
  label: string
}> = [
  { value: undefined, label: '全部' },
  { value: 'DRAFT', label: '草稿' },
  { value: 'PUBLIC', label: '已发布' },
  { value: 'PRIVATE_CUSTOM', label: '定制' }
]

/**
 * 列表筛选的唯一状态源（所有筛选、视角、表格视图与页码全部同步地址栏，
 * 进入编辑器返回后自动恢复现场）。
 */
const filters = reactive({
  mode: 'CATALOG' as 'CATALOG' | 'ORDER',
  tab: 'CATALOG' as SeriesTabKey,
  status: undefined as RecipeDesignerSeriesStatusFilter | undefined,
  search: '',
  onlyDraft: false,
  taxonomyNodeId: '',
  issueFilter: '' as '' | RecipeDesignerSeriesIssueFilter,
  sortBy: 'UPDATED_DESC' as RecipeDesignerSeriesSortBy,
  viewMode: 'SERIES' as 'SERIES' | 'TAXONOMY',
  layout: 'CARD' as 'CARD' | 'TABLE',
  page: 1
})

useFilterQueryState(filters)

// 兼容历史地址栏仅带 mode=ORDER 或 status=PRIVATE_CUSTOM 的链接
if (filters.mode === 'ORDER' && filters.tab !== 'ORDER') {
  filters.tab = 'ORDER'
} else if (filters.tab === 'ORDER' && filters.mode !== 'ORDER') {
  filters.mode = 'ORDER'
} else if (filters.tab === 'PRIVATE') {
  filters.mode = 'CATALOG'
  filters.status = 'PRIVATE_CUSTOM'
} else if (filters.mode === 'CATALOG' && filters.status === 'PRIVATE_CUSTOM') {
  filters.tab = 'PRIVATE'
}

const viewMode = computed<'SERIES' | 'TAXONOMY'>({
  get: () => filters.viewMode,
  set: (value) => {
    const prev = filters.viewMode
    filters.viewMode = value
    if (prev === 'TAXONOMY' && value === 'SERIES') {
      void loadSeries(filters.page)
    }
  }
})

const panoramaSubView = ref<'BOARD' | 'MATRIX' | 'TREE'>('BOARD')

const showTaxonomyStatusFilter = computed(
  () =>
    viewMode.value === 'TAXONOMY' &&
    !(filters.mode === 'CATALOG' && panoramaSubView.value !== 'TREE')
)

function onPanoramaSubViewChange(subView: 'BOARD' | 'MATRIX' | 'TREE') {
  panoramaSubView.value = subView
}

const seriesTotal = ref(0)
const SERIES_PAGE_SIZE = 24
let searchTimer: ReturnType<typeof setTimeout> | null = null

const businessTabs = computed(() => [
  {
    value: 'CATALOG' as SeriesTabKey,
    label: designModeOptions[0]!.label,
    count: summary.value?.catalogTotal
  },
  {
    value: 'PRIVATE' as SeriesTabKey,
    label: '历史私人定制',
    count: summary.value?.privateCustomCount
  },
  {
    value: 'ORDER' as SeriesTabKey,
    label: designModeOptions[1]!.label,
    count: summary.value?.orderCount
  }
])

type KpiKey = 'ALL' | 'PUBLIC' | 'HAS_DRAFT' | 'DRAFT' | 'NEEDS_FIX'

const kpiCards = computed(() => {
  const s = summary.value
  if (!s) return []
  return [
    {
      key: 'ALL' as KpiKey,
      label: '全部产品线',
      count: s.catalogTotal,
      sub: '商城通用食谱系列',
      dot: 'primary'
    },
    {
      key: 'PUBLIC' as KpiKey,
      label: '已上架在售',
      count: s.publicCount,
      sub: '顾客端当前可见商品',
      dot: 'success'
    },
    {
      key: 'HAS_DRAFT' as KpiKey,
      label: '有草稿待发布',
      count: s.hasReleaseDraftCount,
      sub: '含配方修改或资料草稿',
      dot: 'info'
    },
    {
      key: 'DRAFT' as KpiKey,
      label: '设计中草稿',
      count: s.draftCount,
      sub: '尚未上架的新系列',
      dot: 'muted'
    },
    {
      key: 'NEEDS_FIX' as KpiKey,
      label: '需补全资料',
      count: s.needsFixCount,
      sub: `缺封面 ${s.noCoverCount} · 未归类 ${s.unclassifiedCount} · 待改名 ${s.tempNameCount}`,
      dot: 'warning'
    }
  ]
})

const activeKpiKey = computed<KpiKey>(() => {
  if (filters.issueFilter === 'PENDING_UPDATE' || filters.onlyDraft) return 'HAS_DRAFT'
  if (
    filters.issueFilter === 'NEEDS_FIX' ||
    filters.issueFilter === 'NO_COVER' ||
    filters.issueFilter === 'UNCLASSIFIED' ||
    filters.issueFilter === 'TEMP_NAME'
  ) {
    return 'NEEDS_FIX'
  }
  if (filters.status === 'PUBLIC') return 'PUBLIC'
  if (filters.status === 'DRAFT') return 'DRAFT'
  return 'ALL'
})

function applyKpiFilter(key: KpiKey) {
  filters.onlyDraft = false
  filters.issueFilter = ''
  filters.status = undefined
  if (key === 'PUBLIC') {
    filters.status = 'PUBLIC'
  } else if (key === 'DRAFT') {
    filters.status = 'DRAFT'
  } else if (key === 'HAS_DRAFT') {
    filters.issueFilter = 'PENDING_UPDATE'
  } else if (key === 'NEEDS_FIX') {
    filters.issueFilter = 'NEEDS_FIX'
  }
  filters.page = 1
  void loadSeries(1)
}

const taxonomyFilterGroups = computed(() => buildTaxonomyFilterGroups(taxonomyKinds.value))

const hasActiveSeriesFilters = computed(() =>
  Boolean(
    filters.search.trim() ||
      filters.taxonomyNodeId ||
      filters.issueFilter ||
      filters.onlyDraft ||
      (filters.tab === 'CATALOG' && filters.status) ||
      filters.sortBy !== 'UPDATED_DESC'
  )
)

function resetSeriesFilters() {
  filters.search = ''
  filters.taxonomyNodeId = ''
  filters.issueFilter = ''
  filters.onlyDraft = false
  filters.sortBy = 'UPDATED_DESC'
  if (filters.tab === 'CATALOG') {
    filters.status = undefined
  }
  filters.page = 1
  void loadSeries(1)
}

/** 从订单入口带入的参考爱犬 */
const pendingReferenceDogId = ref<string | null>(null)
const pendingScenario = ref<FediafDogScenario | undefined>(undefined)

// 系列发布抽屉
const releaseDrawerVisible = ref(false)
const releaseDrawerSeriesId = ref('')
const releaseDrawerSeriesName = ref('')

// 防误删弹窗
const deleteDialogVisible = ref(false)
const deleteTargetCard = ref<RecipeDesignerSeriesCard | null>(null)
const deleteConfirmInput = ref('')
const deletingSeries = ref(false)

const deleteTargetIsPublic = computed(
  () => deleteTargetCard.value?.businessStatus === 'PUBLIC'
)
const canConfirmDelete = computed(
  () =>
    Boolean(deleteTargetCard.value) &&
    deleteConfirmInput.value.trim() === deleteTargetCard.value!.name
)

// 表格多选与批量操作
const tableRef = ref<any>(null)
const selectedSeriesRows = ref<RecipeDesignerSeriesCard[]>([])
const selectedSeriesIds = computed(() => selectedSeriesRows.value.map((row) => row.id))
const cleaningEmptyDrafts = ref(false)

// 快速归类 / 批量归类弹窗
const classifyDialogVisible = ref(false)
const classifySeriesIds = ref<string[]>([])
const classifySeriesName = ref('')
const classifyInitialNodeIds = ref<string[]>([])

// 跨阶段复制原料
const copyItemsDialogVisible = ref(false)
const copySourceStages = ref<RecipeDesignerSeriesStage[]>([])
const copySourceLifeStage = ref('')
const copyTargetStageLabel = ref('')
const copyTargetCardId = ref('')
const copyTargetStage = ref<RecipeDesignerSeriesStage | null>(null)
const copyingItems = ref(false)
const duplicatingStage = ref(false)

function formatTime(value?: string): string {
  if (!value) return '—'
  const date = new Date(value)
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

function historicalDogNames(card: RecipeDesignerSeriesCard): string {
  const names = card.referenceDogNames ?? []
  if (names.length <= 1) return ''
  return names.slice(1).join('、')
}

function stageVisual(stage: RecipeDesignerSeriesStage) {
  return resolveStageVisualState(stage)
}

function stageCellClass(stage: RecipeDesignerSeriesStage): Record<string, boolean> {
  const { state } = resolveStageVisualState(stage)
  return {
    'stage-cell-pending': state === 'PENDING_UPDATE',
    'stage-cell-published': state === 'PUBLISHED',
    'stage-cell-drafted': state === 'DRAFT',
    'stage-cell-blank': state === 'BLANK'
  }
}

function cardStatusTag(card: RecipeDesignerSeriesCard): {
  label: string
  type: 'success' | 'warning' | 'info' | 'primary'
} {
  if (card.businessStatus === 'PRIVATE_CUSTOM') {
    return { label: '私人定制', type: 'warning' }
  }
  const hasPending =
    Boolean(card.hasReleaseDraft) ||
    Boolean(card.hasPendingUpdates) ||
    (card.pendingStageCount ?? 0) > 0
  if (card.businessStatus === 'PUBLIC' && hasPending) {
    return { label: '有更新待发', type: 'primary' }
  }
  if (card.businessStatus === 'PUBLIC') {
    return { label: '已上架', type: 'success' }
  }
  return { label: '草稿中', type: 'info' }
}

function stageProgressLabel(card: RecipeDesignerSeriesCard): string {
  const total = Array.isArray(card.stages) ? card.stages.length : 0
  const published = Number(card.publishedStageCount) || 0
  return `${Math.min(published, total)}/${total}`
}

function primaryAction(card: RecipeDesignerSeriesCard) {
  return resolveSeriesPrimaryAction(card, filters.tab)
}

function cardStatusNote(card: RecipeDesignerSeriesCard) {
  return buildSeriesStatusNote(card, filters.tab)
}

function openSeriesReleaseDrawer(card: RecipeDesignerSeriesCard): void {
  releaseDrawerSeriesId.value = card.id
  releaseDrawerSeriesName.value = card.name
  releaseDrawerVisible.value = true
}

function handleCardTitleClick(card: RecipeDesignerSeriesCard): void {
  if (filters.tab === 'CATALOG' && card.businessStatus !== 'PRIVATE_CUSTOM') {
    openSeriesReleaseDrawer(card)
    return
  }
  const preferredStage =
    card.stages.find((stage) => Boolean(stage.draftId)) ??
    card.stages.find((stage) => Boolean(stage.recipeId)) ??
    card.stages[0]
  if (preferredStage) {
    void openStage(card, preferredStage)
  }
}

function handlePrimaryAction(card: RecipeDesignerSeriesCard): void {
  if (filters.tab === 'PRIVATE' || card.businessStatus === 'PRIVATE_CUSTOM') {
    handleCardTitleClick(card)
    return
  }
  if (filters.tab === 'ORDER') {
    handleCardTitleClick(card)
    return
  }
  openSeriesReleaseDrawer(card)
}

function openReleaseDrawerFromQuery(): void {
  const seriesIdFromQuery = String(route.query.releaseSeriesId ?? '').trim()
  if (!seriesIdFromQuery) return
  releaseDrawerSeriesId.value = seriesIdFromQuery
  releaseDrawerSeriesName.value = String(
    route.query.releaseSeriesName ?? ''
  ).trim()
  releaseDrawerVisible.value = true

  const query = { ...route.query }
  delete query.releaseSeriesId
  delete query.releaseSeriesName
  void router.replace({ query })
}

async function handleSeriesReleased(): Promise<void> {
  await loadSeries(filters.page)
}

/**
 * 跨页修复：从发布抽屉点击「去设计」某个阶段时，
 * 如果系列在当前页，沿用 openStage；不在当前页，直接用阶段映射创建/复用草稿并跳转。
 */
async function handleDesignStage(stageCode: string): Promise<void> {
  const card = series.value.find((item) => item.id === releaseDrawerSeriesId.value)
  const stage = card?.stages?.find((item) => item.lifeStage === stageCode)
  if (card && stage) {
    await openStage(card, stage)
    return
  }
  const seriesId = releaseDrawerSeriesId.value
  const scenario = LIFE_STAGE_TO_SCENARIO[stageCode]
  if (!seriesId || !scenario) {
    ElMessage.warning('未识别到目标生命阶段，请重试')
    return
  }
  try {
    const draft = await recipeDesignerApi.createSeriesStageDraft(seriesId, { scenario })
    if (draft?.id) {
      releaseDrawerVisible.value = false
      router.push(draftRoute(seriesId, draft.id))
    } else {
      ElMessage.warning('阶段草稿创建失败，请重试')
    }
  } catch {
    // 拦截器已提示
  }
}

async function handleSeriesUpdated(): Promise<void> {
  await loadSeries(filters.page)
}

async function loadTaxonomyTree() {
  try {
    const res = await recipeTaxonomyApi.getTree({ designMode: 'CATALOG' })
    taxonomyKinds.value = Array.isArray(res?.kinds) ? res.kinds : []
  } catch {
    taxonomyKinds.value = []
  }
}

async function loadSeries(targetPage = filters.page) {
  const page = Math.max(1, Number(targetPage) || 1)
  filters.page = page
  loading.value = true
  try {
    const effectiveStatus =
      filters.tab === 'PRIVATE' ? 'PRIVATE_CUSTOM' : filters.status
    const res = await recipeDesignerApi.listSeries({
      designMode: filters.mode,
      status: effectiveStatus,
      excludePrivateCustom: filters.tab === 'CATALOG' && !effectiveStatus ? true : undefined,
      search: filters.search.trim() || undefined,
      hasReleaseDraft: filters.onlyDraft || undefined,
      taxonomyNodeId:
        filters.tab === 'CATALOG' && filters.taxonomyNodeId
          ? filters.taxonomyNodeId
          : undefined,
      issueFilter:
        filters.tab === 'CATALOG' && filters.issueFilter
          ? filters.issueFilter
          : undefined,
      sortBy: filters.sortBy !== 'UPDATED_DESC' ? filters.sortBy : undefined,
      includeSummary: true,
      page,
      pageSize: SERIES_PAGE_SIZE
    })
    if (Array.isArray(res)) {
      series.value = res
      seriesTotal.value = res.length
    } else {
      series.value = res.items
      if (res.summary) {
        summary.value = res.summary
      }
      if (typeof res.total === 'number') {
        seriesTotal.value = res.total
      } else {
        seriesTotal.value =
          (page - 1) * SERIES_PAGE_SIZE +
          res.items.length +
          (res.hasMore ? 1 : 0)
      }
      if (res.items.length === 0 && page > 1) {
        await loadSeries(page - 1)
        return
      }
    }
    clearTableSelection()
  } catch {
    series.value = []
    seriesTotal.value = 0
  } finally {
    loading.value = false
  }
}

function handleSeriesPageChange(page: number) {
  void loadSeries(page)
  window.scrollTo({ top: 0, behavior: 'smooth' })
}

function orderStatusLabel(status: string): string {
  const labels: Record<string, string> = {
    PENDING_PAYMENT: '待付款',
    PAID: '已付款',
    IN_PROGRESS: '制作中',
    DELIVERED: '已交付',
    COMPLETED: '已完成',
    CANCELLED: '已取消',
    AFTERSALE: '售后中'
  }
  return labels[status] ?? status
}

function onStatusFilterChange() {
  filters.page = 1
  void loadSeries(1)
}

function onToolbarFilterChange() {
  filters.page = 1
  void loadSeries(1)
}

function onIssueFilterChange() {
  if (filters.issueFilter) {
    filters.status = undefined
    filters.onlyDraft = false
  }
  filters.page = 1
  void loadSeries(1)
}

function onTabChange(nextTab: SeriesTabKey) {
  if (filters.tab === nextTab) return
  filters.tab = nextTab
  filters.page = 1
  filters.onlyDraft = false
  filters.taxonomyNodeId = ''
  filters.issueFilter = ''
  clearTableSelection()

  if (nextTab === 'ORDER') {
    filters.mode = 'ORDER'
    filters.status = undefined
  } else if (nextTab === 'PRIVATE') {
    filters.mode = 'CATALOG'
    filters.status = 'PRIVATE_CUSTOM'
    if (filters.viewMode === 'TAXONOMY') {
      filters.viewMode = 'SERIES'
    }
  } else {
    filters.mode = 'CATALOG'
    filters.status = undefined
  }
  void loadSeries(1)
}

watch(() => filters.search, () => {
  if (searchTimer) clearTimeout(searchTimer)
  searchTimer = setTimeout(() => {
    filters.page = 1
    void loadSeries(1)
  }, 300)
})

const emptyDescription = computed(() => {
  if (filters.mode === 'ORDER') {
    return filters.search.trim()
      ? `没有找到包含「${filters.search.trim()}」的订单定制系列`
      : '还没有订单定制系列；请从订单设计工作台创建设计'
  }
  if (filters.tab === 'PRIVATE') {
    return filters.search.trim()
      ? `没有找到包含「${filters.search.trim()}」的历史私人定制`
      : '暂无历史私人定制食谱'
  }
  return hasActiveSeriesFilters.value
    ? '没有符合当前筛选条件的食谱系列，试试重置筛选条件'
    : '还没有产品线食谱，点击右上角「新建食谱」开始'
})

async function createSeries() {
  const referenceDogId = pendingReferenceDogId.value || undefined
  const name = buildTemporarySeriesName()
  const scenario = pendingScenario.value
  creating.value = true
  try {
    const card = await recipeDesignerApi.createSeries({
      name,
      referenceDogId,
      scenario
    })
    ElMessage.success(
      referenceDogId
        ? '食谱创建成功，已按参考爱犬带出默认阶段；可在编辑器切换阶段。'
        : '食谱创建成功，正在进入编辑器。'
    )
    pendingReferenceDogId.value = null
    pendingScenario.value = undefined
    const targetDraftId = card?.initialDraftId || card?.stages.find((s) => s.draftId)?.draftId
    if (targetDraftId) {
      markFreshCreatedSeries(card.id, card.name || name)
      router.push(draftRoute(card.id, targetDraftId))
    } else {
      await loadSeries(1)
    }
  } catch {
    // 错误提示由拦截器统一处理
  } finally {
    creating.value = false
  }
}

function getOrderActiveStages(card: RecipeDesignerSeriesCard): RecipeDesignerSeriesStage[] {
  return (card.stages ?? []).filter((stage) => Boolean(stage.draftId || stage.recipeId))
}

function openOrderWorkspace(card: RecipeDesignerSeriesCard) {
  const orderNo = String(card.orderNo || '').trim()
  if (!orderNo) {
    ElMessage.warning('该记录缺少关联订单号，无法打开本单工作台')
    return
  }
  router.push(`/order-design/${encodeURIComponent(orderNo)}`)
}

async function openOrderCardEditor(card: RecipeDesignerSeriesCard) {
  const orderNo = String(card.orderNo || '').trim()
  const activeStage = getOrderActiveStages(card)[0]
  if (orderNo) {
    try {
      const workspace = await orderRecipeDesignApi.getWorkspace(orderNo)
      const matched = workspace.slots.find(
        (slot) =>
          slot.seriesId === card.id ||
          (activeStage?.draftId && slot.draftId === activeStage.draftId)
      )
      if (matched) {
        router.push({
          name: 'RecipeDesignerEditor',
          params: { seriesId: matched.seriesId, draftId: matched.draftId },
          query: { orderId: orderNo, designId: matched.designId }
        })
        return
      }
      // 找不到对应槽位时优先进入工作台，避免漏传 designId 导致无法入仓交付
      router.push(`/order-design/${encodeURIComponent(orderNo)}`)
      return
    } catch {
      // 回落到原阶段跳转
    }
  }
  if (activeStage) {
    await openStage(card, activeStage)
  } else if (orderNo) {
    router.push(`/order-design/${encodeURIComponent(orderNo)}`)
  } else {
    ElMessage.warning('该定制记录暂无可打开的设计草稿')
  }
}

async function openStage(card: RecipeDesignerSeriesCard, stage: RecipeDesignerSeriesStage) {
  entryOrderId.value =
    filters.mode === 'ORDER' && card.orderNo ? card.orderNo : ''
  // 已有草稿时直接跳转，消除进编辑页前阻塞式重复拉取 getDraft 导致的双击延迟
  if (stage.draftId) {
    router.push(draftRoute(card.id, stage.draftId))
    return
  }
  try {
    const draft = await recipeDesignerApi.createSeriesStageDraft(card.id, {
      scenario: stage.scenario
    })
    if (draft?.id) {
      router.push(draftRoute(card.id, draft.id))
    } else {
      ElMessage.warning('阶段草稿创建失败，请重试')
    }
  } catch {
    // 拦截器已提示
  }
}

async function handleCardCommand(command: string, card: RecipeDesignerSeriesCard) {
  if (command === 'duplicate') {
    try {
      await recipeDesignerApi.duplicateSeries(card.id)
      ElMessage.success(
        filters.tab === 'PRIVATE'
          ? '已复制为通用产品线草稿，可切换到「商城产品线」查看'
          : '系列已复制'
      )
      await loadSeries(1)
    } catch {
      // 已提示
    }
  } else if (command === 'classify') {
    if (taxonomyKinds.value.length === 0) {
      await loadTaxonomyTree()
    }
    classifySeriesIds.value = [card.id]
    classifySeriesName.value = card.name
    classifyInitialNodeIds.value = [...(card.taxonomyNodeIds ?? [])]
    classifyDialogVisible.value = true
  } else if (command === 'unpublish') {
    try {
      await ElMessageBox.confirm(
        `下架「${card.name}」后，顾客端将不再展示该食谱系列（已有历史订单不受影响）。确定下架吗？`,
        '下架确认',
        {
          confirmButtonText: '确认下架',
          cancelButtonText: '取消',
          type: 'warning'
        }
      )
      await recipeDesignerApi.unpublishSeries(card.id)
      ElMessage.success('系列已下架')
      await loadSeries(filters.page)
    } catch (error) {
      if (error === 'cancel' || error === 'close') return
    }
  } else if (command === 'delete') {
    deleteTargetCard.value = card
    deleteConfirmInput.value = ''
    deleteDialogVisible.value = true
  }
}

function goToUnpublishFromDelete() {
  const card = deleteTargetCard.value
  deleteDialogVisible.value = false
  if (card) {
    openSeriesReleaseDrawer(card)
  }
}

async function confirmDeleteSeries() {
  const card = deleteTargetCard.value
  if (!card || !canConfirmDelete.value) return
  deletingSeries.value = true
  try {
    await recipeDesignerApi.deleteSeries(card.id, {
      confirmName: card.name,
      confirmUserVisibleRemoval: true
    })
    deleteDialogVisible.value = false
    ElMessage.success('系列已删除')
    await loadSeries(filters.page)
  } catch {
    // 拦截器已提示
  } finally {
    deletingSeries.value = false
  }
}

function handleTableSelectionChange(rows: RecipeDesignerSeriesCard[]) {
  selectedSeriesRows.value = rows
}

function clearTableSelection() {
  selectedSeriesRows.value = []
  tableRef.value?.clearSelection?.()
}

async function openBatchClassifyDialog() {
  if (selectedSeriesIds.value.length === 0) return
  if (taxonomyKinds.value.length === 0) {
    await loadTaxonomyTree()
  }
  classifySeriesIds.value = [...selectedSeriesIds.value]
  classifySeriesName.value = ''
  classifyInitialNodeIds.value = []
  classifyDialogVisible.value = true
}

async function handleClassifySaved() {
  await loadSeries(filters.page)
}

async function handleBatchCleanEmptyDrafts() {
  const emptyDrafts = selectedSeriesRows.value.filter(
    (card) => card.isEmptyDraft === true && card.businessStatus === 'DRAFT'
  )
  const skippedCount = selectedSeriesRows.value.length - emptyDrafts.length
  if (emptyDrafts.length === 0) {
    ElMessage.info('勾选的食谱中没有可清理的空壳草稿（已上架或已填原料的系列会自动跳过）')
    return
  }
  const namesPreview = emptyDrafts
    .slice(0, 5)
    .map((item) => `「${item.name}」`)
    .join('、')
  const suffix = emptyDrafts.length > 5 ? ` 等 ${emptyDrafts.length} 条` : ''
  const skipNote = skippedCount > 0 ? `；其余 ${skippedCount} 条非空或已上架系列将自动跳过` : ''

  try {
    await ElMessageBox.confirm(
      `将清理 ${emptyDrafts.length} 条空草稿：${namesPreview}${suffix}${skipNote}。清理后不可恢复，确定继续吗？`,
      '批量清理空草稿',
      {
        confirmButtonText: `确认清理（${emptyDrafts.length} 条）`,
        cancelButtonText: '取消',
        type: 'warning'
      }
    )
  } catch {
    return
  }

  cleaningEmptyDrafts.value = true
  let deleted = 0
  try {
    for (const card of emptyDrafts) {
      try {
        await recipeDesignerApi.deleteSeries(card.id, {
          confirmName: card.name,
          confirmUserVisibleRemoval: true
        })
        deleted += 1
      } catch {
        // 单条失败继续清理其余空草稿
      }
    }
    if (deleted > 0) {
      ElMessage.success(`已清理 ${deleted} 条空草稿`)
    }
    await loadSeries(filters.page)
  } finally {
    cleaningEmptyDrafts.value = false
  }
}

async function handleStageCommand(
  command: string,
  card: RecipeDesignerSeriesCard,
  stage: RecipeDesignerSeriesStage
) {
  if (command === 'copyItems') {
    openCopyItemsDialog(card, stage)
  } else if (command === 'duplicateStage') {
    try {
      await ElMessageBox.confirm(
        `将「${stage.label}」复制为一个全新的食谱系列（含原料与用量），原系列不受影响。确定继续吗？`,
        '复制为新食谱系列',
        {
          confirmButtonText: '复制',
          cancelButtonText: '取消',
          type: 'info'
        }
      )
    } catch {
      return
    }
    duplicatingStage.value = true
    try {
      await recipeDesignerApi.duplicateSeriesStage(card.id, stage.lifeStage)
      ElMessage.success('已复制为新系列')
      await loadSeries(1)
    } catch {
      // 拦截器已提示
    } finally {
      duplicatingStage.value = false
    }
  }
}

function openCopyItemsDialog(card: RecipeDesignerSeriesCard, targetStage: RecipeDesignerSeriesStage) {
  const sources = resolveCopySourceStages(card.stages, targetStage.lifeStage)
  if (sources.length === 0) {
    ElMessage.info('暂无可复制的来源阶段（其他阶段还没有草稿或正式版本）')
    return
  }
  copyTargetCardId.value = card.id
  copyTargetStage.value = targetStage
  copyTargetStageLabel.value = targetStage.label
  copySourceStages.value = sources
  copySourceLifeStage.value = sources[0]?.lifeStage ?? ''
  copyItemsDialogVisible.value = true
}

async function confirmCopyItems() {
  if (!copyTargetCardId.value || !copyTargetStage.value || !copySourceLifeStage.value) return
  const card = series.value.find((candidate) => candidate.id === copyTargetCardId.value)
  const targetStage = copyTargetStage.value
  const sourceStage = card?.stages.find((s) => s.lifeStage === copySourceLifeStage.value)
  if (!card || !sourceStage || !targetStage) {
    ElMessage.warning('复制信息不完整，请重试')
    return
  }
  copyingItems.value = true
  try {
    const targetDraft = await recipeDesignerApi.copySeriesStageIngredients(
      card.id,
      targetStage.lifeStage,
      { sourceLifeStage: sourceStage.lifeStage }
    )
    const targetDraftId = targetDraft?.id ?? targetStage.draftId ?? ''
    ElMessage.success('已复制原料')
    copyItemsDialogVisible.value = false
    if (targetDraftId) {
      router.push(draftRoute(card.id, targetDraftId))
    }
  } catch {
    // 拦截器已提示
  } finally {
    copyingItems.value = false
  }
}

function rememberListReturnUrl() {
  try {
    sessionStorage.setItem('recipe-designer:last-list-url', route.fullPath)
  } catch {
    // 忽略无痕模式
  }
}

function draftRoute(seriesId: string, draftId: string) {
  rememberListReturnUrl()
  const base = `/recipe-designer/series/${seriesId}/drafts/${draftId}`
  return entryOrderId.value
    ? `${base}?orderId=${encodeURIComponent(entryOrderId.value)}`
    : base
}

async function applyEntryQuery() {
  const dogId = String(route.query.dogId || '').trim()
  const orderId = String(route.query.orderId || '').trim()
  entryOrderId.value = orderId

  if (dogId) {
    pendingReferenceDogId.value = dogId
    try {
      const res: any = await dogApi.getDetail(dogId)
      const detail = res?.data ?? res
      pendingScenario.value = resolveDogScenarioFromDetail(detail) ?? undefined
    } catch {
      pendingScenario.value = undefined
    }
  }

  if (orderId) {
    try {
      const [order, candidates] = await Promise.all([
        customRecipeApi.getOrderDetail(orderId),
        customRecipeApi.listRecipeCandidates(orderId),
      ])
      const quantity = Number((order as any)?.recipeQuantity ?? 1)
      multiOrderProgress.value = {
        orderId,
        quantity: Number.isFinite(quantity) && quantity > 0 ? quantity : 1,
        designed: Array.isArray(candidates) ? candidates.length : 0,
      }
    } catch {
      multiOrderProgress.value = null
    }
  }
}

const HEALTH_UPDATE_DAYS = 7
const healthUpdates = ref<
  Array<{ dogId: string; dogName: string; updatedAt: string }>
>([])

async function loadHealthUpdates() {
  try {
    const res: any = await dogApi.listHealthUpdates(HEALTH_UPDATE_DAYS)
    const items = res?.data?.items
    healthUpdates.value = Array.isArray(items) ? items : []
  } catch {
    healthUpdates.value = []
  }
}

function formatUpdateTime(value: string) {
  const at = new Date(value).getTime()
  if (!Number.isFinite(at)) return ''
  const diffMinutes = Math.floor((Date.now() - at) / 60000)
  if (diffMinutes < 1) return '刚刚'
  if (diffMinutes < 60) return `${diffMinutes} 分钟前`
  const diffHours = Math.floor(diffMinutes / 60)
  if (diffHours < 24) return `${diffHours} 小时前`
  return `${Math.floor(diffHours / 24)} 天前`
}

function openDogHealth(dogId: string) {
  router.push(`/dogs/${dogId}/health`)
}

onMounted(async () => {
  await loadSeries(filters.page)
  openReleaseDrawerFromQuery()
  void applyEntryQuery()
  void loadHealthUpdates()
  void loadTaxonomyTree()
})

onBeforeUnmount(() => {
  if (searchTimer) clearTimeout(searchTimer)
})
</script>

<style scoped>
.recipe-designer-list {
  padding: 20px;
}
.page-header {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  margin-bottom: 16px;
}
.page-header h2 {
  margin: 0 0 4px;
}
.subtitle {
  margin: 0;
  color: #909399;
  font-size: 13px;
}
.header-actions {
  display: flex;
  gap: 8px;
}

.multi-order-progress-alert,
.health-update-alert {
  margin-bottom: 16px;
}
.multi-order-progress-note {
  margin-top: 4px;
  font-size: 13px;
  color: #606266;
}
.health-update-list {
  margin-top: 6px;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.health-update-item {
  display: flex;
  align-items: center;
  gap: 12px;
  font-size: 13px;
}
.health-update-item__name {
  font-weight: 600;
}
.health-update-item__time {
  color: #909399;
  font-size: 12px;
}
.health-update-note {
  margin-top: 6px;
  font-size: 12px;
  color: #909399;
}

/* 顶部管理员待办汇总栏 */
.kpi-grid {
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  gap: 12px;
  margin-bottom: 16px;
}
@media (max-width: 1180px) {
  .kpi-grid {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }
}
@media (max-width: 720px) {
  .kpi-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
.kpi-card {
  display: flex;
  flex-direction: column;
  text-align: left;
  padding: 12px 14px;
  border-radius: 10px;
  border: 1px solid #e4e7ed;
  background: #ffffff;
  cursor: pointer;
  transition: border-color 0.15s, box-shadow 0.15s, background 0.15s;
}
.kpi-card:hover {
  border-color: #a0cfff;
  box-shadow: 0 2px 10px rgba(64, 158, 255, 0.08);
}
.kpi-card.is-active {
  border-color: #409eff;
  background: #f0f7ff;
  box-shadow: 0 0 0 1px #409eff inset;
}
.kpi-card__top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.kpi-card__label {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  font-weight: 500;
  color: #606266;
}
.kpi-card__count {
  font-size: 20px;
  font-weight: 600;
  color: #303133;
  font-variant-numeric: tabular-nums;
}
.kpi-card__sub {
  margin-top: 4px;
  font-size: 12px;
  color: #909399;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.kpi-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  flex-shrink: 0;
}
.kpi-dot--primary { background: #409eff; }
.kpi-dot--success { background: #67c23a; }
.kpi-dot--info { background: #0ea5e9; }
.kpi-dot--muted { background: #909399; }
.kpi-dot--warning { background: #e6a23c; }

/* 卡片头部：第一层业务页签 + 视角切换 */
.top-tabs-row {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: center;
  gap: 12px;
}
.business-tabs {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}
.business-tab {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 6px 12px;
  border: 1px solid transparent;
  border-radius: 8px;
  background: transparent;
  color: #606266;
  font-size: 13px;
  font-weight: 500;
  cursor: pointer;
  transition: background 0.15s, color 0.15s;
}
.business-tab:hover {
  background: #f5f7fa;
  color: #303133;
}
.business-tab.is-active {
  background: #409eff;
  color: #ffffff;
}
.business-tab__badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 0 6px;
  min-width: 20px;
  height: 18px;
  border-radius: 999px;
  font-size: 11px;
  background: #f0f2f5;
  color: #606266;
}
.business-tab.is-active .business-tab__badge {
  background: rgba(255, 255, 255, 0.22);
  color: #ffffff;
}
.top-tabs-right {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}

/* 第二层精简工具条 */
.series-toolbar {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: center;
  gap: 10px;
  padding-bottom: 12px;
  border-bottom: 1px solid #ebeef5;
}
.series-toolbar__left {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  flex: 1;
  min-width: 0;
}
.series-toolbar__right {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-shrink: 0;
}
.series-search {
  width: 240px;
}
.toolbar-select {
  width: 148px;
}
.toolbar-select--sort {
  width: 178px;
}
.result-count {
  font-size: 12px;
  color: #909399;
}

/* 批量操作浮条 */
.batch-action-bar {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: center;
  gap: 10px;
  padding: 10px 14px;
  margin-top: 12px;
  border-radius: 8px;
  background: #ecf5ff;
  border: 1px solid #b3d8ff;
  font-size: 13px;
}
.batch-action-bar__left,
.batch-action-bar__right {
  display: flex;
  align-items: center;
  gap: 10px;
}

/* 阶段图例条 */
.stage-legend-bar {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
  padding: 10px 0 12px;
  font-size: 12px;
  color: #909399;
}
.stage-legend-items {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 14px;
}
.legend-title {
  font-weight: 500;
  color: #606266;
}
.legend-item {
  display: inline-flex;
  align-items: center;
  gap: 5px;
}
.legend-swatch {
  width: 10px;
  height: 10px;
  border-radius: 3px;
  display: inline-block;
}
.legend-swatch--published { background: #67c23a; }
.legend-swatch--pending { background: #e6a23c; }
.legend-swatch--draft { background: #409eff; }
.legend-swatch--blank {
  background: #fafafa;
  border: 1px dashed #c0c4cc;
}
.legend-tip {
  color: #909399;
}

/* 卡片网格：宽屏每行 4 列，中等屏幕 3 列，窄屏 2/1 列 */
.series-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 14px;
  min-height: 120px;
}
@media (max-width: 1439px) {
  .series-grid {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }
}
@media (max-width: 1099px) {
  .series-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
@media (max-width: 739px) {
  .series-grid {
    grid-template-columns: minmax(0, 1fr);
  }
}

.series-card {
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  gap: 10px;
  border: 1px solid #e4e7ed;
  border-radius: 10px;
  padding: 12px;
  background: #ffffff;
  transition: box-shadow 0.2s, border-color 0.2s;
}
.series-card:hover {
  border-color: #c6e2ff;
  box-shadow: 0 6px 18px rgba(0, 0, 0, 0.06);
}

.series-card__top {
  display: flex;
  align-items: flex-start;
  gap: 10px;
}
/* 缩略图与封面一致采用 16:9 比例（96×54），不裁剪左右主体 */
.series-thumb {
  width: 96px;
  aspect-ratio: 16 / 9;
  border-radius: 8px;
  flex-shrink: 0;
  overflow: hidden;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
}
.series-thumb--image {
  border: 1px solid #ebeef5;
  background: #f5f7fa;
  cursor: pointer;
}
.series-thumb--image img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}
.series-thumb--empty {
  border: 1px dashed #e6a23c;
  background: #fdf6ec;
  color: #e6a23c;
  font-size: 11px;
  gap: 2px;
  cursor: pointer;
}
.thumb-empty-icon {
  font-size: 15px;
}
.series-thumb--private {
  width: 54px;
  height: 54px;
  aspect-ratio: 1 / 1;
  border: 1px solid #f3d19e;
  background: #fdf6ec;
  font-size: 22px;
}

.series-card__info {
  flex: 1;
  min-width: 0;
}
.series-card-head {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  gap: 8px;
}
.series-name-btn {
  border: none;
  padding: 0;
  margin: 0;
  background: transparent;
  font-weight: 600;
  font-size: 15px;
  color: #303133;
  text-align: left;
  cursor: pointer;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  max-width: 100%;
}
.series-name-btn:hover {
  color: #409eff;
}
.status-pill {
  flex-shrink: 0;
}

.series-tags-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  margin-top: 6px;
}
.series-core-foods {
  margin-top: 6px;
  font-size: 12px;
  color: #606266;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.dog-chip {
  display: inline-flex;
  align-items: center;
  background: #f4f4f5;
  border-radius: 10px;
  padding: 1px 8px;
  font-size: 12px;
  color: #606266;
}
.dog-chip.muted {
  color: #909399;
}
.order-meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  margin-top: 6px;
  font-size: 12px;
  color: #606266;
}

/* 5 阶段清晰无截断矩阵 */
.stage-grid {
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  gap: 4px;
}
.stage-cell {
  position: relative;
  border: 1px solid #ebeef5;
  border-radius: 7px;
  padding: 6px 2px;
  text-align: center;
  background: #fafafa;
  min-width: 0;
}
.stage-cell.stage-clickable {
  cursor: pointer;
  transition: transform 0.12s, border-color 0.15s, box-shadow 0.15s;
}
.stage-cell.stage-clickable:hover {
  transform: translateY(-1px);
  box-shadow: 0 2px 6px rgba(0, 0, 0, 0.08);
}
.stage-cell.stage-cell-published {
  border-color: #b3e19d;
  background: #f0f9eb;
  color: #529b2e;
}
.stage-cell.stage-cell-pending {
  border-color: #f3d19e;
  background: #fdf6ec;
  color: #b88230;
}
.stage-cell.stage-cell-drafted {
  border-color: #a0cfff;
  background: #ecf5ff;
  color: #337ecc;
}
.stage-cell.stage-cell-blank {
  border: 1px dashed #dcdfe6;
  background: #fafafa;
  color: #909399;
}

.stage-hover-guard {
  position: absolute;
  top: 2px;
  right: 2px;
  opacity: 0;
  pointer-events: none;
  transition: opacity 0.12s;
}
.stage-cell:hover .stage-hover-guard,
.stage-hover-guard:focus-within {
  opacity: 1;
  pointer-events: auto;
}
.stage-copy-trigger {
  width: 18px;
  height: 18px;
  border-radius: 4px;
  border: 1px solid #dcdfe6;
  background: rgba(255, 255, 255, 0.92);
  color: #606266;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 0;
  cursor: pointer;
  font-size: 11px;
}
.stage-copy-trigger:hover {
  border-color: #409eff;
  color: #409eff;
}

.stage-label {
  font-size: 11px;
  font-weight: 500;
  line-height: 1.25;
  white-space: nowrap;
}
.stage-status-line {
  margin-top: 4px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  font-size: 11px;
}
.stage-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  flex-shrink: 0;
}
.stage-dot--published { background: #67c23a; }
.stage-dot--pending_update { background: #e6a23c; }
.stage-dot--draft { background: #409eff; }
.stage-dot--blank { background: #c0c4cc; }

/* 卡片底部 */
.series-card__footer {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 10px;
  padding-top: 10px;
  border-top: 1px solid #f0f2f5;
}
.series-footer-meta {
  flex: 1;
  min-width: 0;
}
.series-note {
  font-size: 12px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.series-note--warning {
  color: #d97706;
  font-weight: 500;
}
.series-note--primary {
  color: #409eff;
  font-weight: 500;
}
.series-note--muted {
  color: #909399;
}
.series-submeta {
  margin-top: 3px;
  font-size: 12px;
  color: #909399;
}
.series-card-actions {
  display: flex;
  align-items: center;
  gap: 4px;
  flex-shrink: 0;
}
.card-more-btn {
  padding: 5px;
  color: #909399;
}
.card-more-btn:hover {
  color: #303133;
}
.dropdown-warn-text {
  color: #e6a23c;
}
.dropdown-danger-text {
  color: #f56c6c;
}

/* 表格巡检视图 */
.series-table-wrap {
  width: 100%;
}
.table-series-cell {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}
/* 表格缩略图同样按 16:9 封面比例展示（64×36） */
.table-thumb {
  width: 64px;
  height: 36px;
  aspect-ratio: 16 / 9;
  border-radius: 6px;
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: center;
}
.table-thumb--img {
  object-fit: cover;
  border: 1px solid #ebeef5;
  background: #f5f7fa;
  cursor: pointer;
}
.table-thumb--empty {
  border: 1px dashed #e6a23c;
  background: #fdf6ec;
  color: #e6a23c;
  font-size: 11px;
  cursor: pointer;
}
.table-thumb--private {
  width: 36px;
  height: 36px;
  aspect-ratio: 1 / 1;
  border: 1px solid #f3d19e;
  background: #fdf6ec;
  font-size: 16px;
}
.table-series-text {
  min-width: 0;
  flex: 1;
}
.table-name-btn {
  border: none;
  background: transparent;
  padding: 0;
  font-size: 13px;
  font-weight: 600;
  color: #303133;
  cursor: pointer;
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  display: block;
}
.table-name-btn:hover {
  color: #409eff;
}
.table-series-sub {
  display: flex;
  gap: 6px;
  margin-top: 2px;
  font-size: 11px;
  color: #909399;
}
.sub-warn {
  color: #e6a23c;
  font-weight: 500;
}
.table-tags {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}
.order-stage-summary {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  padding: 6px 0 2px;
}
.order-stage-summary__empty {
  font-size: 12px;
  color: #909399;
}
.table-stages {
  display: flex;
  align-items: center;
  gap: 4px;
}
.table-stage-chip {
  padding: 3px 6px;
  border-radius: 5px;
  border: 1px solid #ebeef5;
  font-size: 11px;
  cursor: pointer;
  white-space: nowrap;
  transition: opacity 0.12s;
}
.table-stage-chip:hover {
  opacity: 0.85;
}
.table-stage-chip.stage-cell-published {
  border-color: #b3e19d;
  background: #f0f9eb;
  color: #529b2e;
}
.table-stage-chip.stage-cell-pending {
  border-color: #f3d19e;
  background: #fdf6ec;
  color: #b88230;
}
.table-stage-chip.stage-cell-drafted {
  border-color: #a0cfff;
  background: #ecf5ff;
  color: #337ecc;
}
.table-stage-chip.stage-cell-blank {
  border: 1px dashed #dcdfe6;
  background: #fafafa;
  color: #909399;
}
.table-actions {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}
.updated-at {
  color: #909399;
  font-variant-numeric: tabular-nums;
}

.series-pagination {
  display: flex;
  justify-content: center;
  margin-top: 18px;
}

.dialog-lead {
  margin: 0 0 14px;
  font-size: 13px;
  line-height: 1.6;
  color: #606266;
}
.delete-input-label {
  margin: 0 0 8px;
  font-size: 13px;
  color: #303133;
}
.full-width {
  width: 100%;
}
.form-tip {
  font-size: 12px;
  color: #909399;
  line-height: 1.5;
  margin-top: 4px;
}
.copy-source-group {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin-bottom: 12px;
}
</style>
