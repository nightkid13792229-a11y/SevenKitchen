<template>
  <!-- 当前营养方案总览弹窗 -->
  <el-dialog
    :model-value="overviewVisible"
    title="当前营养方案总览"
    width="580px"
    append-to-body
    destroy-on-close
    @update:model-value="(val: boolean) => emit('update:overviewVisible', val)"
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

  <!-- 约束双板块依据弹窗（设立依据 + 结论依据 / 文献原文 / 中文直译） -->
  <el-dialog
    :model-value="constraintVisible"
    :title="constraintDetail?.title || '约束依据详情'"
    width="600px"
    append-to-body
    destroy-on-close
    @update:model-value="(val: boolean) => emit('update:constraintVisible', val)"
  >
    <div v-if="constraintDetail" class="constraint-detail-body">
      <div class="constraint-detail-head">
        <el-tag
          v-if="constraintDetail.kind"
          size="small"
          :type="constraintDetail.kind === 'NUMERIC' ? 'warning' : 'primary'"
          effect="light"
        >
          {{ constraintDetail.kind === 'NUMERIC' ? '数值约束' : '非数值约束' }}
        </el-tag>
        <el-tag
          v-if="constraintDetail.hard !== undefined"
          size="small"
          :type="constraintDetail.hard ? 'danger' : 'info'"
          effect="plain"
        >
          {{ constraintDetail.hard ? '硬约束' : '参考建议' }}
        </el-tag>
        <el-tag
          v-if="constraintDetail.valueSourceGradeBadge"
          size="small"
          :type="constraintDetail.valueSourceGradeBadge.tagType"
          effect="light"
          :data-testid="`${testIdPrefix}-grounding-grade-badge`"
        >
          {{ constraintDetail.valueSourceGradeBadge.label }}
        </el-tag>
        <el-tag
          v-if="constraintDetail.academicReadStatusBadge"
          size="small"
          :type="constraintDetail.academicReadStatusBadge.tagType"
          effect="light"
          :data-testid="`${testIdPrefix}-grounding-academic-badge`"
        >
          {{ constraintDetail.academicReadStatusBadge.label }}
        </el-tag>
        <el-tag
          v-if="constraintDetail.quoteStatusBadge"
          size="small"
          :type="constraintDetail.quoteStatusBadge.tagType"
          effect="light"
          :data-testid="`${testIdPrefix}-grounding-quote-badge`"
        >
          {{ constraintDetail.quoteStatusBadge.label }}
        </el-tag>
        <span class="constraint-detail-value">{{ constraintDetail.targetText }}</span>
      </div>

      <div class="constraint-basis-card">
        <div class="constraint-basis-card__title">一、设立依据</div>
        <div class="constraint-basis-card__text">
          {{ constraintDetail.establishmentBasis || '未单独填写设立依据' }}
        </div>
      </div>

      <div class="constraint-basis-card">
        <div class="constraint-basis-card__title">二、结论依据</div>
        <div class="constraint-basis-card__text">
          {{ constraintDetail.conclusionBasis || '以当前配方定位与评估标准为准' }}
        </div>
        <div
          v-if="
            constraintDetail.sourceReference ||
              constraintDetail.sourceQuote ||
              constraintDetail.sourceQuoteZh
          "
          class="constraint-source-box"
        >
          <div v-if="constraintDetail.sourceReference" class="constraint-source-item">
            <div class="constraint-source-item__label">具体来源</div>
            <div class="constraint-source-item__value">{{ constraintDetail.sourceReference }}</div>
          </div>
          <div v-if="constraintDetail.sourceQuote" class="constraint-source-item">
            <div class="constraint-source-item__label">文献原文</div>
            <div class="constraint-source-item__quote">{{ constraintDetail.sourceQuote }}</div>
          </div>
          <div v-if="constraintDetail.sourceQuoteZh" class="constraint-source-item">
            <div class="constraint-source-item__label">中文直译</div>
            <div class="constraint-source-item__value">{{ constraintDetail.sourceQuoteZh }}</div>
          </div>
        </div>
      </div>
    </div>
  </el-dialog>
</template>

<script setup lang="ts">
import type { GroundingBadgeSpec } from '@/utils/recipeDesigner/planGroundingBadges'

export interface SharedConstraintDetailView {
  title: string
  targetText: string
  kind?: 'NUMERIC' | 'NON_NUTRIENT'
  hard?: boolean
  valueSourceGradeBadge?: GroundingBadgeSpec | null
  academicReadStatusBadge?: GroundingBadgeSpec | null
  quoteStatusBadge?: GroundingBadgeSpec | null
  establishmentBasis?: string
  conclusionBasis?: string
  sourceReference?: string
  sourceQuote?: string
  sourceQuoteZh?: string
}

withDefaults(
  defineProps<{
    overviewVisible: boolean
    constraintVisible: boolean
    activePlan?: {
      summary?: string | null
      rationale?: string | null
      inheritedFrom?: { name?: string | null } | null
    } | null
    constraintDetail?: SharedConstraintDetailView | null
    testIdPrefix?: string
  }>(),
  {
    activePlan: null,
    constraintDetail: null,
    testIdPrefix: 'plan-insight'
  }
)

const emit = defineEmits<{
  (e: 'update:overviewVisible', val: boolean): void
  (e: 'update:constraintVisible', val: boolean): void
}>()
</script>

<style scoped>
.plan-overview-body {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.plan-overview-origin {
  font-size: 12px;
  color: #409eff;
  background: #ecf5ff;
  padding: 6px 10px;
  border-radius: 6px;
}
.plan-overview-section__title {
  font-size: 12px;
  font-weight: 600;
  color: #606266;
  margin-bottom: 4px;
}
.plan-overview-section__text {
  font-size: 13px;
  color: #303133;
  line-height: 1.6;
}
.plan-overview-section__text--pre {
  white-space: pre-wrap;
}
.constraint-detail-body {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.constraint-detail-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}
.constraint-detail-value {
  font-size: 13px;
  font-weight: 600;
  color: #303133;
}
.constraint-basis-card {
  background: #fafafa;
  border: 1px solid #ebeef5;
  border-radius: 6px;
  padding: 10px 12px;
}
.constraint-basis-card__title {
  font-size: 12px;
  font-weight: 600;
  color: #303133;
  margin-bottom: 4px;
}
.constraint-basis-card__text {
  font-size: 12.5px;
  color: #303133;
  line-height: 1.6;
  white-space: pre-wrap;
}
.constraint-source-box {
  margin-top: 8px;
  padding-top: 8px;
  border-top: 1px dashed #dcdfe6;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.constraint-source-item__label {
  font-size: 11px;
  color: #909399;
}
.constraint-source-item__value {
  font-size: 12px;
  color: #303133;
  line-height: 1.5;
}
.constraint-source-item__quote {
  font-size: 12px;
  color: #606266;
  font-style: italic;
  line-height: 1.5;
}
</style>
