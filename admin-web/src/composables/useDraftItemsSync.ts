/**
 * 草稿原料明细单飞最新态同步器（2026-12-09 撤销/重做重构）
 *
 * 取代旧的增量队列 useDesignerSaveQueue：
 * - 唯一写通道：所有编辑（含新增原料/补剂）与撤销/重做统一走 PUT /drafts/:id/items/sync；
 * - 500ms 防抖 + 单飞串行循环（inFlight 期间有新改动会在结束后自动续发最新快照）；
 * - 指纹短路：500ms 内改完又撤回已落盘态直接跳过请求，不误刷版本号；
 * - 真正阻塞的 flushNow()：等待防抖与全部在途及后续脏版本落盘完成；
 * - 草稿隔离：固化每次请求的 draftId，切草稿后自动忽略旧草稿的迟到响应；
 * - 错误分级：5xx/网络自动重试 3 次，409 标记冲突供用户二选一，4xx 明确提示不死循环。
 */
import { ref } from 'vue'
import { ElMessage } from 'element-plus'
import { recipeDesignerApi } from '@/api/recipeDesigner'
import type {
  DesignerItem,
  SyncDesignRecipeItemPayload,
  SyncDesignRecipeItemsResult,
  SyncDesignRecipeSupplementTargetPayload
} from '@/types/recipeDesigner'
import {
  computeItemsFingerprint,
  getItemClientKey
} from './useRecipeDesignerHistory'

const DEBOUNCE_MS = 500
const RETRY_DELAY_MS = 1000
const MAX_AUTO_RETRY = 3

export type DraftSyncStatus =
  | 'idle'
  | 'pending'
  | 'saving'
  | 'error'
  | 'conflict'

export interface DraftSyncConflictInfo {
  message: string
  currentIngredientsRevision?: number
}

export interface UseDraftItemsSyncOptions {
  getDraftId: () => string
  getItems: () => DesignerItem[]
  onSynced: (
    result: SyncDesignRecipeItemsResult,
    meta: { draftId: string; isLatest: boolean }
  ) => void
  onConflict?: (info: DraftSyncConflictInfo) => void
  onRejected?: (message: string, status: number | null) => void
  debounceMs?: number
  retryDelayMs?: number
  maxAutoRetry?: number
}

function resolveStatusCode(error: unknown): number | null {
  const status = (error as { response?: { status?: unknown } })?.response
    ?.status
  return typeof status === 'number' ? status : null
}

function resolveErrorMessage(error: unknown): string {
  const candidate = error as {
    response?: { data?: { message?: string | string[] } }
    message?: string
  }
  const msg = candidate?.response?.data?.message
  if (Array.isArray(msg) && msg.length > 0) return String(msg[0])
  if (typeof msg === 'string' && msg.trim()) return msg
  return candidate?.message || '保存失败'
}

function isRetryableError(error: unknown): boolean {
  const status = resolveStatusCode(error)
  if (status === null) return true
  if (status === 408 || status === 429) return true
  return status >= 500
}

function isLocalTempId(id: string | undefined): boolean {
  const value = String(id ?? '').trim()
  return !value || value.startsWith('local-') || value.startsWith('ck-')
}

export function buildSyncItemPayload(
  item: DesignerItem
): SyncDesignRecipeItemPayload {
  const clientKey = getItemClientKey(item)
  const ingredientId =
    String(item.ingredientId ?? item.ingredient?.id ?? '').trim() || undefined
  const nutritionFoodId = String(item.nutritionFoodId ?? '').trim()

  let supplementTargets: SyncDesignRecipeSupplementTargetPayload[] | undefined
  if (Array.isArray(item.supplementTargets) && item.supplementTargets.length > 0) {
    const mapped: SyncDesignRecipeSupplementTargetPayload[] = []
    for (const raw of item.supplementTargets) {
      const fieldPath = String(raw?.fieldPath ?? '').trim()
      if (!fieldPath) continue
      const targetValue = Number(raw.targetValue)
      mapped.push({
        fieldPath,
        ...(raw.label ? { label: raw.label } : {}),
        ...(raw.unit ? { unit: raw.unit } : {}),
        ...(Number.isFinite(targetValue) && targetValue > 0
          ? { targetValue }
          : {})
      })
    }
    if (mapped.length > 0) {
      supplementTargets = mapped
    }
  }

  const preparationMethod =
    item.preparationMethod === undefined
      ? undefined
      : String(item.preparationMethod ?? '').trim() || null

  return {
    ...(isLocalTempId(item.id) ? {} : { id: item.id }),
    clientKey,
    ...(ingredientId ? { ingredientId } : {}),
    nutritionFoodId,
    weightG: Number(item.weightG ?? 0),
    includeInAssessment: item.includeInAssessment !== false,
    ...(preparationMethod !== undefined ? { preparationMethod } : {}),
    ...(item.nutrientTargetKey !== undefined
      ? { nutrientTargetKey: item.nutrientTargetKey }
      : {}),
    ...(item.nutrientTargetValue !== undefined
      ? { nutrientTargetValue: item.nutrientTargetValue }
      : {}),
    ...(supplementTargets ? { supplementTargets } : {}),
    ...(item.supplementAlternatives !== undefined
      ? { supplementAlternatives: item.supplementAlternatives }
      : {})
  }
}

export function useDraftItemsSync(options: UseDraftItemsSyncOptions) {
  const debounceMs = options.debounceMs ?? DEBOUNCE_MS
  const retryDelayMs = options.retryDelayMs ?? RETRY_DELAY_MS
  const maxAutoRetry = options.maxAutoRetry ?? MAX_AUTO_RETRY

  const saveStatus = ref<DraftSyncStatus>('idle')
  const saveError = ref<string | null>(null)
  const willAutoRetry = ref(false)
  const serverRevision = ref<number | undefined>(undefined)

  let activeDraftId = ''
  let lastSyncedFingerprint = ''
  let dirtyVersion = 0
  let syncedVersion = 0
  let syncEpoch = 0
  let retryCount = 0
  let timer: ReturnType<typeof setTimeout> | null = null
  let inFlightPromise: Promise<boolean> | null = null
  let forceOverwriteOnce = false

  function clearTimer() {
    if (timer) {
      clearTimeout(timer)
      timer = null
    }
  }

  function reset(
    draftId: string,
    revision: number | undefined,
    initialItems: DesignerItem[]
  ) {
    clearTimer()
    syncEpoch += 1
    activeDraftId = draftId
    serverRevision.value = revision
    lastSyncedFingerprint = computeItemsFingerprint(initialItems)
    dirtyVersion = 0
    syncedVersion = 0
    retryCount = 0
    forceOverwriteOnce = false
    saveStatus.value = 'idle'
    saveError.value = null
    willAutoRetry.value = false
  }

  function markSynced(
    revision: number | undefined,
    syncedItems: DesignerItem[]
  ) {
    clearTimer()
    syncEpoch += 1
    if (revision !== undefined) {
      serverRevision.value = revision
    }
    lastSyncedFingerprint = computeItemsFingerprint(syncedItems)
    syncedVersion = dirtyVersion
    retryCount = 0
    forceOverwriteOnce = false
    saveStatus.value = 'idle'
    saveError.value = null
    willAutoRetry.value = false
  }

  /** 放弃待发出的本地防抖同步并作废同草稿在途请求（用于跨阶段复制原料 / 恢复正式版等显式覆盖前） */
  function discardPending() {
    clearTimer()
    syncEpoch += 1
    syncedVersion = dirtyVersion
    retryCount = 0
    forceOverwriteOnce = false
    saveStatus.value = 'idle'
    saveError.value = null
    willAutoRetry.value = false
  }

  /**
   * 同步失败并回滚本地快照后的状态自愈：
   * - 取消可能已挂起的 5xx 自动重试定时器，防止悬空重试；
   * - 若回滚后的本地明细已与上次落盘态一致，恢复 idle 状态（避免永久卡在 error 拦截入仓检查）；
   * - 若回滚后仍有更早的未保存修改，重新排队同步。
   */
  function reconcileAfterRollback() {
    clearTimer()
    retryCount = 0
    forceOverwriteOnce = false
    willAutoRetry.value = false
    const currentFingerprint = computeItemsFingerprint(options.getItems())
    if (currentFingerprint === lastSyncedFingerprint) {
      syncedVersion = dirtyVersion
      saveStatus.value = 'idle'
      saveError.value = null
      return
    }
    scheduleSync()
  }

  function scheduleTimer(delayMs: number) {
    clearTimer()
    timer = setTimeout(() => {
      timer = null
      void runSyncLoop()
    }, delayMs)
  }

  function scheduleSync() {
    const currentDraftId = options.getDraftId()
    if (!currentDraftId) return
    if (activeDraftId && activeDraftId !== currentDraftId) {
      activeDraftId = currentDraftId
    }
    dirtyVersion += 1
    retryCount = 0
    saveError.value = null
    willAutoRetry.value = false

    const currentFingerprint = computeItemsFingerprint(options.getItems())
    // 500ms 内改完又撤销回已落盘态，且当前没有在飞请求：直接短路不发请求
    if (!inFlightPromise && currentFingerprint === lastSyncedFingerprint) {
      clearTimer()
      syncedVersion = dirtyVersion
      saveStatus.value = 'idle'
      return
    }

    saveStatus.value = 'pending'
    scheduleTimer(debounceMs)
  }

  async function runSyncLoop(): Promise<boolean> {
    if (inFlightPromise) {
      return inFlightPromise
    }

    const execute = async (): Promise<boolean> => {
      while (syncedVersion < dirtyVersion) {
        const requestDraftId = options.getDraftId()
        if (!requestDraftId) {
          syncedVersion = dirtyVersion
          saveStatus.value = 'idle'
          return true
        }
        activeDraftId = requestDraftId
        const requestEpoch = syncEpoch

        const targetVersion = dirtyVersion
        const currentItems = options.getItems()
        const targetFingerprint = computeItemsFingerprint(currentItems)

        if (!forceOverwriteOnce && targetFingerprint === lastSyncedFingerprint) {
          syncedVersion = targetVersion
          if (dirtyVersion === targetVersion) {
            saveStatus.value = 'idle'
            saveError.value = null
            willAutoRetry.value = false
          }
          continue
        }

        const expectedRevision = forceOverwriteOnce
          ? undefined
          : serverRevision.value
        const payloadItems = currentItems.map(buildSyncItemPayload)
        saveStatus.value = 'saving'
        willAutoRetry.value = false

        try {
          const result = await recipeDesignerApi.syncDraftItems(requestDraftId, {
            ...(expectedRevision !== undefined
              ? { expectedIngredientsRevision: expectedRevision }
              : {}),
            items: payloadItems
          })

          // 期间已切换草稿或显式重置/作废了待发任务：忽略迟到响应
          if (activeDraftId !== requestDraftId || syncEpoch !== requestEpoch) {
            return true
          }

          forceOverwriteOnce = false
          retryCount = 0
          saveError.value = null
          serverRevision.value = result.ingredientsRevision
          syncedVersion = targetVersion

          const isLatest = dirtyVersion === targetVersion
          options.onSynced(result, { draftId: requestDraftId, isLatest })

          // 在 onSynced 合入服务端带出的预处理/补剂落库目标后再固化最新指纹
          lastSyncedFingerprint = isLatest
            ? computeItemsFingerprint(options.getItems())
            : targetFingerprint

          if (isLatest) {
            saveStatus.value = 'idle'
          }
        } catch (error) {
          if (activeDraftId !== requestDraftId || syncEpoch !== requestEpoch) {
            return true
          }

          const status = resolveStatusCode(error)
          const message = resolveErrorMessage(error)
          saveError.value = message

          if (status === 409) {
            forceOverwriteOnce = false
            willAutoRetry.value = false
            saveStatus.value = 'conflict'
            const responseData = (
              error as {
                response?: {
                  data?: { currentIngredientsRevision?: number; message?: string }
                }
              }
            )?.response?.data
            options.onConflict?.({
              message,
              currentIngredientsRevision:
                responseData?.currentIngredientsRevision
            })
            return false
          }

          if (isRetryableError(error)) {
            retryCount += 1
            saveStatus.value = 'error'
            if (retryCount <= maxAutoRetry) {
              willAutoRetry.value = true
              scheduleTimer(retryDelayMs)
            } else {
              willAutoRetry.value = false
              ElMessage.error('多次保存失败，请检查网络后点击重试')
            }
            return false
          }

          // 4xx 校验拒绝：停止自动重试并把状态交由调用方处理（不破坏历史栈）
          forceOverwriteOnce = false
          willAutoRetry.value = false
          saveStatus.value = 'error'
          syncedVersion = targetVersion
          options.onRejected?.(message, status)
          return false
        }
      }
      return true
    }

    inFlightPromise = execute().finally(() => {
      inFlightPromise = null
    })
    return inFlightPromise
  }

  /**
   * 立即同步并真正等待在途与所有新脏版本落盘完成。
   * - 指纹兜底：即使调用方未先调 scheduleSync()，只要当前明细与上次落盘态不同也会自动触发同步；
   * - forceOverwrite / forceRetry 在等待旧在飞请求结束后再置位，避免被旧请求的 catch 清掉。
   */
  async function flushNow(flushOptions?: {
    forceOverwrite?: boolean
    forceRetry?: boolean
  }): Promise<boolean> {
    clearTimer()
    if (inFlightPromise) {
      const prevOk = await inFlightPromise
      if (
        !prevOk &&
        !flushOptions?.forceOverwrite &&
        !flushOptions?.forceRetry &&
        syncedVersion < dirtyVersion
      ) {
        return false
      }
    }
    if (flushOptions?.forceOverwrite) {
      forceOverwriteOnce = true
      dirtyVersion = Math.max(dirtyVersion, syncedVersion + 1)
    } else if (
      flushOptions?.forceRetry ||
      computeItemsFingerprint(options.getItems()) !== lastSyncedFingerprint
    ) {
      dirtyVersion = Math.max(dirtyVersion, syncedVersion + 1)
    }
    if (syncedVersion < dirtyVersion) {
      return runSyncLoop()
    }
    return saveStatus.value !== 'error' && saveStatus.value !== 'conflict'
  }

  function hasPending(): boolean {
    return (
      dirtyVersion > syncedVersion ||
      Boolean(inFlightPromise) ||
      timer !== null
    )
  }

  return {
    saveStatus,
    saveError,
    willAutoRetry,
    serverRevision,
    reset,
    markSynced,
    discardPending,
    reconcileAfterRollback,
    scheduleSync,
    flushNow,
    hasPending
  }
}
