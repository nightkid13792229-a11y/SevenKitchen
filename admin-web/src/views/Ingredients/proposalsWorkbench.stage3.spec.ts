import { describe, expect, it } from 'vitest'
import {
  PROPOSAL_ACTION_LABELS,
  PROPOSAL_SOURCE_LABELS,
  PROPOSAL_STATUS_LABELS,
  canApproveProposal,
  canDiscardProposal,
  canInlineEditProposal,
  formatDiffValue,
  isSafeHttpUrl,
  needsConfirmForceOption,
  needsPriceForceOption,
} from './components/proposalDisplayHelpers'
import {
  buildConfirmForceDialogText,
  extractConfirmForceError,
} from '@/utils/ingredientUpdateGuard'
import workbenchSource from './ProposalsWorkbench.vue?raw'
import detailPaneSource from './components/ProposalDetailPane.vue?raw'
import ingredientsIndexSource from './index.vue?raw'
import nutritionDialogSource from './components/IngredientNutritionDialog.vue?raw'
import ingredientFormSource from './IngredientForm.vue?raw'
import supplementCatalogSource from '@/views/SupplementShop/Catalog.vue?raw'
import adminMenuSource from '@/constants/adminMenu.ts?raw'
import mainLayoutSource from '@/layouts/MainLayout.vue?raw'
import workbenchApiSource from '@/api/workbench.ts?raw'

describe('阶段三 · 统一原料审核工作台与表单升级', () => {
  it('正确映射提案状态/动作/来源并格式化差异值', () => {
    expect(PROPOSAL_STATUS_LABELS.PENDING_REVIEW).toBe('待审核')
    expect(PROPOSAL_ACTION_LABELS.CREATE).toBe('新增')
    expect(PROPOSAL_SOURCE_LABELS.HEALTH_AUDIT).toBe('健康巡检')
    expect(formatDiffValue(null)).toBe('（空）')
    expect(formatDiffValue(true)).toBe('是')
    expect(formatDiffValue(false)).toBe('否')
    expect(formatDiffValue(['鸡肉', '鸭肉'])).toBe('鸡肉、鸭肉')
    expect(isSafeHttpUrl('https://example.com/a')).toBe(true)
    expect(isSafeHttpUrl('javascript:alert(1)')).toBe(false)
  })

  it('严格区分 ADMIN 与 STAFF 的审核/作废/在线微调权限', () => {
    expect(canApproveProposal('ADMIN', 'PENDING_REVIEW')).toBe(true)
    expect(canApproveProposal('STAFF', 'PENDING_REVIEW')).toBe(false)
    expect(canApproveProposal('ADMIN', 'DRAFT')).toBe(false)

    // PENDING_REVIEW 仅 ADMIN 可直接微调
    expect(canInlineEditProposal({ status: 'PENDING_REVIEW', createdBy: 'staff-1' }, 'ADMIN', 'admin-1')).toBe(true)
    expect(canInlineEditProposal({ status: 'PENDING_REVIEW', createdBy: 'staff-1' }, 'STAFF', 'staff-1')).toBe(false)

    // DRAFT / REJECTED 创建人或 ADMIN 可编辑/作废
    expect(canInlineEditProposal({ status: 'DRAFT', createdBy: 'staff-1' }, 'STAFF', 'staff-1')).toBe(true)
    expect(canInlineEditProposal({ status: 'REJECTED', createdBy: 'staff-1' }, 'STAFF', 'staff-2')).toBe(false)
    expect(canDiscardProposal({ status: 'PENDING_REVIEW', createdBy: 'staff-1' }, 'STAFF', 'staff-2')).toBe(false)
    expect(canDiscardProposal({ status: 'PENDING_REVIEW', createdBy: 'staff-1' }, 'STAFF', 'staff-1')).toBe(true)
    expect(canDiscardProposal({ status: 'PENDING_REVIEW', createdBy: 'staff-1' }, 'ADMIN', 'admin-1')).toBe(true)
    expect(canDiscardProposal({ status: 'APPROVED', createdBy: 'staff-1' }, 'ADMIN', 'admin-1')).toBe(false)
  })

  it('正确识别 409 CONFIRM_FORCE_REQUIRED 并拼装中文风险提示', () => {
    const nonMatch = extractConfirmForceError({ response: { status: 400, data: { message: '参数错误' } } })
    expect(nonMatch.matched).toBe(false)

    const match = extractConfirmForceError({
      response: {
        status: 409,
        data: {
          code: 'CONFIRM_FORCE_REQUIRED',
          message: '存在在用食谱，确认强制关闭？',
          impacts: {
            recipeCount: 5,
            currentStock: 120,
            isLastActiveInGroup: true,
            equivalenceGroupName: '维E组',
          },
        },
      },
    })
    expect(match.matched).toBe(true)
    const text = buildConfirmForceDialogText(match)
    expect(text).toContain('在用食谱：5 个')
    expect(text).toContain('当前账面库存：120')
    expect(text).toContain('维E组')
  })

  it('根据预览结果按需显示显式放行勾选框', () => {
    expect(
      needsPriceForceOption({
        blockers: [{ level: 'BLOCKER', code: 'PRICE_JUMP_CONFIRM_REQUIRED', message: '跳价' }],
        warnings: [],
        impacts: [],
        recipeImpactCount: 0,
        hasConcurrencyConflict: false,
        conflictFields: [],
        willForkSharedNutritionFood: false,
        willDemoteEquivalenceGroup: null,
        safeForBatchApprove: false,
      }),
    ).toBe(true)

    expect(
      needsConfirmForceOption({
        blockers: [{ level: 'BLOCKER', code: 'CONFIRM_FORCE_REQUIRED', message: '关闭风险' }],
        warnings: [],
        impacts: [],
        recipeImpactCount: 0,
        hasConcurrencyConflict: false,
        conflictFields: [],
        willForkSharedNutritionFood: false,
        willDemoteEquivalenceGroup: null,
        safeForBatchApprove: false,
      }),
    ).toBe(true)
  })

  it('工作台完整接线审批、批量通过、退回、回查、覆盖选项与角色提示', () => {
    expect(workbenchSource).toContain('batchApprove')
    expect(workbenchSource).toContain('ingredient-proposals-updated')
    expect(workbenchSource).toContain('需管理员审批')
    expect(detailPaneSource).toContain('overrideConflict')
    expect(detailPaneSource).toContain('reapproveGroup')
    expect(detailPaneSource).toContain('forcePriceChange')
    expect(detailPaneSource).toContain('confirmForce')
    expect(detailPaneSource).toContain('reverify')
    expect(detailPaneSource).toContain('通过并看下一条')
  })

  it('原料库与营养弹窗零内置 AI 按钮，并接线待审提案提醒', () => {
    expect(ingredientsIndexSource).not.toContain('FoodStructuredCreation')
    expect(ingredientsIndexSource).not.toContain('SupplementDraftCreation')
    expect(ingredientsIndexSource).not.toContain('SupplementOptionForm')
    expect(ingredientsIndexSource).toContain('pendingProposalCount')
    expect(ingredientsIndexSource).toContain('updateIngredientWithGuards')

    expect(nutritionDialogSource).not.toContain('Agent 添加档案')
    expect(nutritionDialogSource).not.toContain('IngredientNutritionWorkbenchDrawer')
    expect(nutritionDialogSource).not.toContain('nutritionGovernanceApi')
  })

  it('人工表单、补剂上架清单与侧边栏角标完整接线', () => {
    for (const field of [
      'physicalForm',
      'isOilBased',
      'shelfLifeMonths',
      'storageCondition',
      'openedShelfLifeDays',
      'supplementRetailEnabled',
      'allergenTagIds',
    ]) {
      expect(ingredientFormSource).toContain(field)
    }
    expect(supplementCatalogSource).toContain('updateIngredientWithGuards')
    expect(supplementCatalogSource).toContain('pendingProposalMap')
    expect(adminMenuSource).toContain('ingredientProposals')
    expect(mainLayoutSource).toContain('ingredientProposals')
    expect(mainLayoutSource).toContain('ingredient-proposals-updated')
    expect(workbenchApiSource).toContain('ingredientProposals')
  })
})
