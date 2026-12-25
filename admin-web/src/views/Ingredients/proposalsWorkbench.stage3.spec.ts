import { describe, expect, it } from 'vitest'
import {
  HEALTH_AUDIT_ISSUE_LABELS,
  PROPOSAL_ACTION_LABELS,
  PROPOSAL_SOURCE_LABELS,
  PROPOSAL_STATUS_LABELS,
  READINESS_LEVEL_LABELS,
  canApproveProposal,
  canDiscardProposal,
  canInlineEditProposal,
  canSubmitProposal,
  formatDiffValue,
  getUnresolvedBlockers,
  isSafeHttpUrl,
  needsConfirmForceOption,
  needsPriceForceOption,
} from './components/proposalDisplayHelpers'
import {
  buildConfirmForceDialogText,
  extractConfirmForceError,
} from '@/utils/ingredientUpdateGuard'
import { shouldShowSupplementPurchaseFields } from '@/utils/ingredientTypeCapabilities'
import workbenchSource from './ProposalsWorkbench.vue?raw'
import detailPaneSource from './components/ProposalDetailPane.vue?raw'
import createDialogSource from './components/ProposalCreateDialog.vue?raw'
import healthAuditPanelSource from './components/IngredientHealthAuditPanel.vue?raw'
import nutritionSourcesPanelSource from './components/NutritionSourcesPanel.vue?raw'
import ingredientsIndexSource from './index.vue?raw'
import nutritionDialogSource from './components/IngredientNutritionDialog.vue?raw'
import ingredientFormSource from './IngredientForm.vue?raw'
import supplementCatalogSource from '@/views/SupplementShop/Catalog.vue?raw'
import adminMenuSource from '@/constants/adminMenu.ts?raw'
import mainLayoutSource from '@/layouts/MainLayout.vue?raw'
import workbenchApiSource from '@/api/workbench.ts?raw'
import userStoreSource from '@/store/user.ts?raw'

describe('阶段三 · 统一原料审核工作台与质量修复回归', () => {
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

  it('严格区分 ADMIN 与 STAFF 的审核/提交/作废/在线微调权限', () => {
    expect(canApproveProposal('ADMIN', 'PENDING_REVIEW')).toBe(true)
    expect(canApproveProposal('STAFF', 'PENDING_REVIEW')).toBe(false)
    expect(canApproveProposal('ADMIN', 'DRAFT')).toBe(false)

    // PENDING_REVIEW 仅 ADMIN 可直接微调
    expect(canInlineEditProposal({ status: 'PENDING_REVIEW', createdBy: 'staff-1' }, 'ADMIN', 'admin-1')).toBe(true)
    expect(canInlineEditProposal({ status: 'PENDING_REVIEW', createdBy: 'staff-1' }, 'STAFF', 'staff-1')).toBe(false)

    // DRAFT / REJECTED 创建人或 ADMIN 可编辑/提交/作废
    expect(canInlineEditProposal({ status: 'DRAFT', createdBy: 'staff-1' }, 'STAFF', 'staff-1')).toBe(true)
    expect(canInlineEditProposal({ status: 'REJECTED', createdBy: 'staff-1' }, 'STAFF', 'staff-2')).toBe(false)
    expect(canSubmitProposal({ status: 'DRAFT', createdBy: 'staff-1' }, 'STAFF', 'staff-1')).toBe(true)
    expect(canSubmitProposal({ status: 'DRAFT', createdBy: 'staff-1' }, 'STAFF', 'staff-2')).toBe(false)
    expect(canSubmitProposal({ status: 'REJECTED', createdBy: 'staff-1' }, 'ADMIN', 'admin-1')).toBe(true)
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

  it('严格匹配后端可覆盖的阻断码并计算未解决阻断数', () => {
    // 仅 PRICE_JUMP_TOO_LARGE 显示 forcePriceChange
    expect(
      needsPriceForceOption({
        blockers: [{ level: 'BLOCKER', code: 'PRICE_JUMP_TOO_LARGE', message: '跳价' }],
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
      needsPriceForceOption({
        blockers: [{ level: 'BLOCKER', code: 'FOOD_MANUAL_PRICE_FORBIDDEN', message: '禁止手改食材价' }],
        warnings: [],
        impacts: [],
        recipeImpactCount: 0,
        hasConcurrencyConflict: false,
        conflictFields: [],
        willForkSharedNutritionFood: false,
        willDemoteEquivalenceGroup: null,
        safeForBatchApprove: false,
      }),
    ).toBe(false)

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

    const preview = {
      blockers: [
        { level: 'BLOCKER' as const, code: 'CONCURRENCY_CONFLICT', message: '冲突' },
        { level: 'BLOCKER' as const, code: 'PRICE_JUMP_TOO_LARGE', message: '跳价' },
        { level: 'BLOCKER' as const, code: 'UNIT_INVALID', message: '单位非法' },
      ],
      warnings: [],
      impacts: [],
      recipeImpactCount: 0,
      hasConcurrencyConflict: true,
      conflictFields: ['name'],
      willForkSharedNutritionFood: false,
      willDemoteEquivalenceGroup: null,
      safeForBatchApprove: false,
    }
    expect(getUnresolvedBlockers(preview, {}).length).toBe(3)
    expect(
      getUnresolvedBlockers(preview, { overrideConflict: true, forcePriceChange: true }).map((b) => b.code),
    ).toEqual(['UNIT_INVALID'])
  })

  it('健康巡检问题码与 FEDIAF 就绪度完整汉化', () => {
    for (const code of [
      'PRIMARY_NUTRITION_MISSING',
      'SUPPLEMENT_FORM_MISSING',
      'FOOD_ZERO_COST',
      'PACKAGING_UNMOUNTED',
      'COMPLIANCE_NAME_NOT_IN_CATALOG',
      'NUTRITION_SYNC_DRIFT',
    ]) {
      expect(HEALTH_AUDIT_ISSUE_LABELS[code]).toBeTruthy()
      expect(HEALTH_AUDIT_ISSUE_LABELS[code]).not.toBe(code)
    }
    expect(READINESS_LEVEL_LABELS.READY_FULL).toBe('完全就绪')
    expect(READINESS_LEVEL_LABELS.NOT_READY).toBe('未就绪')
    expect(healthAuditPanelSource).toContain('READINESS_LEVEL_LABELS')
    expect(healthAuditPanelSource).toContain('defineExpose')
  })

  it('P0-1: 回查报告严格读取 resultSummary.verification 嵌套结构', () => {
    expect(detailPaneSource).toContain('resultSummary?.verification')
    expect(detailPaneSource).not.toContain('detail.resultSummary.checks')
    expect(workbenchSource).toContain('res.resultSummary?.verification?.ok')
    expect(workbenchSource).not.toContain('res.verification?.ok')
  })

  it('P0-2 & P0-4: 原料库弹窗位于 el-tabs 外且支持 ingredientId 定位', () => {
    const tabsCloseIdx = ingredientsIndexSource.indexOf('</el-tabs>')
    const dialogIdx = ingredientsIndexSource.indexOf('v-model="dialogVisible"')
    expect(tabsCloseIdx).toBeGreaterThan(0)
    expect(dialogIdx).toBeGreaterThan(tabsCloseIdx)
    expect(ingredientsIndexSource).toContain('append-to-body')
    expect(ingredientsIndexSource).toContain('query.ingredientId')
    expect(detailPaneSource).toContain('query: { ingredientId }')
  })

  it('P0-3: 补剂仅开启商城上架时仍显示采购/定价字段', () => {
    expect(
      shouldShowSupplementPurchaseFields({
        type: 'SUPPLEMENT',
        procurementEnabled: false,
        supplementRetailEnabled: true,
      }),
    ).toBe(true)
    expect(
      shouldShowSupplementPurchaseFields({
        type: 'SUPPLEMENT',
        procurementEnabled: false,
        supplementRetailEnabled: false,
      }),
    ).toBe(false)
  })

  it('P0-5: 营养源入库本地检索展示 sourceRecordId 并传递生熟状态', () => {
    expect(nutritionSourcesPanelSource).toContain('row.sourceRecordId')
    expect(nutritionSourcesPanelSource).toContain('state: searchState.value')
    expect(nutritionSourcesPanelSource).toContain('isAdmin')
  })

  it('P1-1 & P1-4 & P2: 新建提案含每份单位数、百分比可食部与营养源绑定', () => {
    expect(createDialogSource).toContain('servingUnitsPerDose')
    expect(createDialogSource).toContain('toEdibleYieldPercent')
    expect(createDialogSource).toContain('createBlankNutritionProfile')
    expect(createDialogSource).toContain('fixBaseline')
    expect(detailPaneSource).toContain('servingUnitsPerDose')
    expect(detailPaneSource).toContain('nonImageAttachments')
    expect(detailPaneSource).toContain('labelText')
  })

  it('工作台、日常表单、补剂清单、侧边栏角标与退出登录状态完整收口', () => {
    expect(workbenchSource).toContain('listRequestSeq')
    expect(workbenchSource).toContain('detailRequestSeq')
    expect(workbenchSource).toContain('batchApprove')
    expect(workbenchSource).toContain('ingredient-proposals-updated')
    expect(workbenchSource).toContain('需管理员审批')

    expect(ingredientsIndexSource).not.toContain('FoodStructuredCreation')
    expect(ingredientsIndexSource).not.toContain('SupplementDraftCreation')
    expect(ingredientsIndexSource).not.toContain('SupplementOptionForm')
    expect(ingredientsIndexSource).toContain('pendingProposalCount')
    expect(ingredientsIndexSource).toContain('updateIngredientWithGuards')

    expect(nutritionDialogSource).not.toContain('Agent 添加档案')
    expect(nutritionDialogSource).not.toContain('IngredientNutritionWorkbenchDrawer')
    expect(nutritionDialogSource).not.toContain('nutritionGovernanceApi')

    for (const field of [
      'physicalForm',
      'isOilBased',
      'shelfLifeMonths',
      'storageCondition',
      'openedShelfLifeDays',
      'supplementRetailEnabled',
      'allergenTagIds',
      'baseUnitLockReason',
      '!allergensDirty.value',
    ]) {
      expect(ingredientFormSource).toContain(field)
    }

    expect(supplementCatalogSource).toContain('updateIngredientWithGuards')
    expect(supplementCatalogSource).toContain('pendingProposalMap')
    expect(adminMenuSource).toContain('ingredientProposals')
    expect(mainLayoutSource).toContain('ingredientProposals')
    expect(mainLayoutSource).toContain('ingredient-proposals-updated')
    expect(workbenchApiSource).toContain('ingredientProposals')
    expect(userStoreSource).toContain('userInfo.value = null')
  })
})
