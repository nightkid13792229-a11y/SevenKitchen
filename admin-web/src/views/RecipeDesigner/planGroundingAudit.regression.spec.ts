import { describe, expect, it } from 'vitest'
import {
  academicReadStatusBadge,
  findItemGroundingFlag,
  getAdvisoryReviewNotes,
  quoteStatusBadge,
  valueSourceGradeBadge,
  type PlanCitationAudit,
} from '@/utils/recipeDesigner/planGroundingBadges'
import drawerSource from '@/views/RecipeDesigner/components/RecipeAgentDrawer.vue?raw'
import dogInsightSource from '@/views/RecipeDesigner/components/DogInsightPanel.vue?raw'
import catalogInsightSource from '@/views/RecipeDesigner/components/CatalogSeriesInsightPanel.vue?raw'
import apiSource from '@/api/recipeDesigner.ts?raw'

function stripComments(source: string): string {
  return source
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/[^\n]*/g, '$1')
}

describe('方案 3：营养方案防幻觉透明徽章与独立审稿批注可视化', () => {
  describe('徽章映射与审计数据提取纯函数', () => {
    it('准确映射 4 种数值来源分级颜色与文案', () => {
      expect(valueSourceGradeBadge('SOURCE_EXACT')).toEqual({
        label: '文献原值',
        tagType: 'success',
      })
      expect(valueSourceGradeBadge('SOURCE_DERIVED')).toEqual({
        label: '文献换算',
        tagType: 'primary',
      })
      expect(valueSourceGradeBadge('CLINICAL_JUDGMENT')).toEqual({
        label: '临床建议值·待确认',
        tagType: 'warning',
      })
      expect(valueSourceGradeBadge('USER_SPECIFIED')).toEqual({
        label: '人工指定',
        tagType: 'info',
      })
      expect(valueSourceGradeBadge(undefined)).toBeNull()
    })

    it('仅在 ACADEMIC_WEB 来源时展示学术阅读深度徽章', () => {
      expect(academicReadStatusBadge('FULL_TEXT', 'ACADEMIC_WEB')).toEqual({
        label: '已读全文',
        tagType: 'success',
      })
      expect(academicReadStatusBadge('ABSTRACT_ONLY', 'ACADEMIC_WEB')).toEqual({
        label: '仅读摘要',
        tagType: 'warning',
      })
      expect(academicReadStatusBadge('SEARCH_ONLY', 'ACADEMIC_WEB')).toEqual({
        label: '仅搜索预览',
        tagType: 'warning',
      })
      expect(academicReadStatusBadge('FULL_TEXT', 'KB')).toBeNull()
      expect(academicReadStatusBadge('ABSTRACT_ONLY', 'USER_SPECIFIED')).toBeNull()
    })

    it('仅当 quoteStatus === UNVERIFIED 时展示「摘录待核对」软提示', () => {
      expect(quoteStatusBadge('UNVERIFIED')).toEqual({
        label: '摘录待核对',
        tagType: 'warning',
      })
      expect(quoteStatusBadge('VERIFIED')).toBeNull()
      expect(quoteStatusBadge('IMAGE_PAGE_SKIPPED')).toBeNull()
      expect(quoteStatusBadge('NOT_APPLICABLE')).toBeNull()
    })

    it('按 section + key 检索 itemFlags，并正确过滤空的 advisoryReview.notes', () => {
      const audit: PlanCitationAudit = {
        citedCount: 1,
        verified: ['SACN5-68:22'],
        unverified: [],
        itemFlags: [
          {
            section: 'constraint',
            key: 'fat',
            label: '粗脂肪',
            valueSourceGrade: 'CLINICAL_JUDGMENT',
            quoteStatus: 'VERIFIED',
          },
          {
            section: 'nonNutrient',
            key: 'omega3',
            label: 'Omega-3 来源',
            valueSourceGrade: 'SOURCE_DERIVED',
            academicReadStatus: 'ABSTRACT_ONLY',
            quoteStatus: 'UNVERIFIED',
          },
        ],
        advisoryReview: {
          status: 'HAS_NOTES',
          reviewedAt: '2026-12-14T10:00:00.000Z',
          latencyMs: 1800,
          notes: [
            {
              severity: 'WARN',
              targetKey: 'fat',
              message: 'LuLu 体况偏瘦（BCS 3/9），中度限脂同时需关注能量密度。',
            },
            {
              severity: 'INFO',
              message: '   ',
            },
          ],
        },
      }

      expect(findItemGroundingFlag(audit, 'constraint', 'fat')).toMatchObject({
        valueSourceGrade: 'CLINICAL_JUDGMENT',
        quoteStatus: 'VERIFIED',
      })
      expect(findItemGroundingFlag(audit, 'nonNutrient', 'omega3')).toMatchObject({
        academicReadStatus: 'ABSTRACT_ONLY',
        quoteStatus: 'UNVERIFIED',
      })
      expect(findItemGroundingFlag(audit, 'constraint', 'missing')).toBeNull()

      const notes = getAdvisoryReviewNotes(audit)
      expect(notes).toHaveLength(1)
      expect(notes[0]).toMatchObject({
        severity: 'WARN',
        targetKey: 'fat',
      })
      expect(
        getAdvisoryReviewNotes({
          ...audit,
          advisoryReview: {
            status: 'PASSED',
            reviewedAt: '2026-12-14T10:00:00.000Z',
            latencyMs: 800,
            notes: [],
          },
        })
      ).toEqual([])
    })
  })

  describe('组件与 API 接线锁定', () => {
    it('API 类型声明已透出 valueSourceGrade、itemFlags、advisoryReview 与 pendingRevisionAudit', () => {
      const code = stripComments(apiSource)
      expect(code).toContain('valueSourceGrade?:')
      expect(code).toContain('itemFlags?:')
      expect(code).toContain('advisoryReview?:')
      expect(code).toContain('pendingRevisionAudit?:')
    })

    it('RecipeAgentDrawer 在方案表、约束依据弹窗与确认按钮上方接入透明徽章和「AI 复核提醒」卡片，并在 pendingPlanRevision 对比卡中隔离读取 pendingRevisionAudit', () => {
      const code = stripComments(drawerSource)
      expect(code).toContain('constraintGroundingBadges(item)')
      expect(code).toContain('nonNutrientGroundingBadges(item)')
      expect(code).toContain('data-testid="plan-advisory-review-card"')
      expect(code).toContain('AI 复核提醒')
      expect(code).toContain('advisoryReviewNotes.length')
      expect(code).toContain('data-testid="modal-grounding-grade-badge"')
      expect(code).toContain('data-testid="modal-grounding-academic-status-badge"')
      expect(code).toContain('data-testid="modal-grounding-quote-unverified-badge"')
      // 确保待确认修订卡独立读取 pendingRevisionAudit，不污染当前生效方案卡
      expect(code).toContain('session.value?.citationAudit?.pendingRevisionAudit')
      expect(code).toContain('data-testid="pending-revision-grounding-badges"')
      expect(code).toContain('data-testid="pending-revision-advisory-review-card"')
      expect(code).toContain('pendingRevisionAdvisoryNotes.length')
      // 确保「AI 复核提醒」卡片排在确认方案按钮之前
      const advisoryIdx = code.indexOf('data-testid="plan-advisory-review-card"')
      const actionsIdx = code.indexOf('v-if="!session.planConfirmedAt"')
      expect(advisoryIdx).toBeGreaterThan(-1)
      expect(actionsIdx).toBeGreaterThan(advisoryIdx)
    })

    it('DogInsightPanel 与 CatalogSeriesInsightPanel 依据弹窗同步展示来源分级/阅读深度/摘录待核对徽章', () => {
      const dogCode = stripComments(dogInsightSource)
      expect(dogCode).toContain('data-testid="dog-insight-grounding-grade-badge"')
      expect(dogCode).toContain('data-testid="dog-insight-grounding-academic-badge"')
      expect(dogCode).toContain('data-testid="dog-insight-grounding-quote-badge"')
      expect(dogCode).toContain('findItemGroundingFlag')

      const catalogCode = stripComments(catalogInsightSource)
      expect(catalogCode).toContain('data-testid="catalog-insight-grounding-grade-badge"')
      expect(catalogCode).toContain('data-testid="catalog-insight-grounding-academic-badge"')
      expect(catalogCode).toContain('data-testid="catalog-insight-grounding-quote-badge"')
      expect(catalogCode).toContain('findItemGroundingFlag')
    })
  })
})
