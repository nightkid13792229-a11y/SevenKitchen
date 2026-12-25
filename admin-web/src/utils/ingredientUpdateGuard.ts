import { ElMessage, ElMessageBox } from 'element-plus'
import { ingredientApi } from '@/api/ingredients'
import { ingredientWorkbenchApi } from '@/api/ingredientWorkbench'
import type { Ingredient, IngredientForm } from '@/types/ingredient'
import { getApiErrorMessage, isUserCancel } from '@/utils/apiError'

export interface ConfirmForceErrorMatch {
  matched: boolean
  message: string
  impacts?: {
    recipeCount?: number
    currentStock?: number
    isLastActiveInGroup?: boolean
    equivalenceGroupName?: string | null
    disablingProcurement?: boolean
    disablingRetail?: boolean
  }
}

export function extractConfirmForceError(error: unknown): ConfirmForceErrorMatch {
  const err = error as {
    response?: {
      status?: number
      data?: {
        code?: string
        message?: string
        impacts?: ConfirmForceErrorMatch['impacts']
      }
    }
  }
  const status = err?.response?.status
  const code = err?.response?.data?.code
  if (status === 409 && code === 'CONFIRM_FORCE_REQUIRED') {
    return {
      matched: true,
      message: err.response?.data?.message || '当前操作存在业务影响，确认要强制继续吗？',
      impacts: err.response?.data?.impacts,
    }
  }
  return { matched: false, message: '' }
}

export function buildConfirmForceDialogText(match: ConfirmForceErrorMatch): string {
  const lines: string[] = [match.message]
  const impacts = match.impacts
  if (impacts) {
    const details: string[] = []
    if (typeof impacts.recipeCount === 'number' && impacts.recipeCount > 0) {
      details.push(`在用食谱：${impacts.recipeCount} 个`)
    }
    if (typeof impacts.currentStock === 'number' && Math.abs(impacts.currentStock) > 1e-6) {
      details.push(`当前账面库存：${impacts.currentStock}`)
    }
    if (impacts.isLastActiveInGroup) {
      details.push(
        `是已审等价组「${impacts.equivalenceGroupName || ''}」内最后一个商城在售成员`,
      )
    }
    if (details.length > 0) {
      lines.push('', '具体影响：', ...details.map((d) => `· ${d}`))
    }
  }
  return lines.join('\n')
}

/**
 * 统一更新已有原料（支持 409 CONFIRM_FORCE_REQUIRED 二次确认 + 过敏原标签落库）。
 * 返回 null 表示用户在二次确认弹窗点了取消。
 */
export async function updateIngredientWithGuards(
  id: string,
  data: Partial<IngredientForm>,
): Promise<Ingredient | null> {
  const { allergenTagIds, allergensDirty, ...updateBody } = data
  let updated: Ingredient

  try {
    updated = await ingredientApi.update(id, updateBody, { silent: true })
  } catch (error: unknown) {
    const guard = extractConfirmForceError(error)
    if (!guard.matched) {
      ElMessage.error(getApiErrorMessage(error, '保存标准原料失败'))
      throw error
    }

    try {
      await ElMessageBox.confirm(
        buildConfirmForceDialogText(guard),
        '强制关闭风险确认',
        {
          type: 'warning',
          confirmButtonText: '确认强制保存',
          cancelButtonText: '取消',
        },
      )
    } catch (cancelErr) {
      if (isUserCancel(cancelErr)) return null
      throw cancelErr
    }

    try {
      updated = await ingredientApi.update(
        id,
        { ...updateBody, confirmForce: true },
        { silent: true },
      )
    } catch (retryError: unknown) {
      ElMessage.error(getApiErrorMessage(retryError, '保存标准原料失败'))
      throw retryError
    }
  }

  if (allergensDirty && Array.isArray(allergenTagIds)) {
    try {
      await ingredientWorkbenchApi.setIngredientAllergens(id, allergenTagIds, 'MANUAL', {
        silent: true,
      })
    } catch (allergenError: unknown) {
      ElMessage.error(getApiErrorMessage(allergenError, '原料已保存，但过敏原标签更新失败'))
      throw allergenError
    }
  }

  return updated
}
