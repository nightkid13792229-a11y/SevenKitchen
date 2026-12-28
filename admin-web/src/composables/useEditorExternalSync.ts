import { ref, type Ref } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { recipeDesignerApi } from '@/api/recipeDesigner'
import type { DesignRecipeDraftDetail } from '@/types/recipeDesigner'
import type { DraftSyncConflictInfo } from '@/composables/useDraftItemsSync'

export interface UseEditorExternalSyncOptions {
  draft: Ref<DesignRecipeDraftDetail | null>
  currentDraftId: Ref<string>
  initialLoading: Ref<boolean>
  saveStatus: Ref<string>
  hasPending: () => boolean
  discardPending: () => void
  flushNow: (opts?: { forceOverwrite?: boolean; forceRetry?: boolean }) => Promise<boolean>
  loadDraft: (targetDraftId?: string) => Promise<void>
  reloadExternalItemsAsSnapshot: (label: string) => Promise<void>
  onAfterManualRefresh?: () => void
}

function snapshotRemoteVersion(detail: DesignRecipeDraftDetail | null) {
  return {
    contentRevision: detail?.contentRevision ?? 0,
    ingredientsRevision: detail?.ingredientsRevision ?? 0,
    seriesName: String(detail?.series?.name ?? detail?.name ?? '').trim(),
    updatedAt: String(detail?.updatedAt ?? '')
  }
}

/**
 * 外部 Agent / 跨窗口协同更新检测（Option B：顶部醒目提醒，手动点刷新，不静默覆盖）
 * 以及 409 版本冲突二步保护弹窗。
 */
export function useEditorExternalSync(options: UseEditorExternalSyncOptions) {
  const externalUpdateBannerVisible = ref(false)
  const externalUpdateBannerText = ref(
    '检测到外部 Agent 或其他页面已更新当前草稿，点击「立即刷新最新」查看最新内容。'
  )
  const manualRefreshing = ref(false)

  let lastRemoteCheckAt = 0
  let remoteCheckInFlight = false
  let conflictDialogOpen = false

  async function checkForExternalDraftUpdates(): Promise<void> {
    const id = options.draft.value?.id || options.currentDraftId.value
    if (
      !id ||
      options.initialLoading.value ||
      manualRefreshing.value ||
      remoteCheckInFlight ||
      conflictDialogOpen ||
      options.saveStatus.value === 'saving'
    ) {
      return
    }
    const now = Date.now()
    if (now - lastRemoteCheckAt < 4000) return
    lastRemoteCheckAt = now
    remoteCheckInFlight = true
    try {
      const latest = await recipeDesignerApi.getDraft(id)
      if (!options.draft.value || options.draft.value.id !== latest.id) return
      const localSnap = snapshotRemoteVersion(options.draft.value)
      const remoteSnap = snapshotRemoteVersion(latest)
      const hasRemoteChange =
        remoteSnap.contentRevision > localSnap.contentRevision ||
        remoteSnap.ingredientsRevision > localSnap.ingredientsRevision ||
        (remoteSnap.seriesName !== '' && remoteSnap.seriesName !== localSnap.seriesName)
      if (hasRemoteChange) {
        const reasons: string[] = []
        if (remoteSnap.ingredientsRevision > localSnap.ingredientsRevision) {
          reasons.push('原料配方')
        }
        if (remoteSnap.contentRevision > localSnap.contentRevision) {
          reasons.push('步骤/文案/特殊营养目标')
        }
        if (remoteSnap.seriesName !== localSnap.seriesName) {
          reasons.push(`名称已更新为「${remoteSnap.seriesName}」`)
        }
        externalUpdateBannerText.value = `检测到后台已有最新更新（${reasons.join('、') || '草稿内容已变化'}），点击右侧按钮刷新最新内容。`
        externalUpdateBannerVisible.value = true
      }
    } catch {
      // 静默检查失败不打扰用户
    } finally {
      remoteCheckInFlight = false
    }
  }

  function handleVisibilityOrFocus() {
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return
    void checkForExternalDraftUpdates()
  }

  async function handleManualRefresh() {
    const id = options.draft.value?.id || options.currentDraftId.value
    if (!id || manualRefreshing.value) return
    if (options.hasPending()) {
      try {
        await ElMessageBox.confirm(
          '当前页面还有尚未保存成功的本地修改。刷新最新内容将会以服务端最新数据为准（原本地修改会保留在撤销历史中），是否继续？',
          '刷新最新内容',
          {
            type: 'warning',
            confirmButtonText: '确认刷新',
            cancelButtonText: '先不刷新'
          }
        )
      } catch {
        return
      }
    }
    manualRefreshing.value = true
    try {
      options.discardPending()
      await options.loadDraft(id)
      externalUpdateBannerVisible.value = false
      options.onAfterManualRefresh?.()
      ElMessage.success('已加载服务端最新内容')
    } catch {
      ElMessage.error('刷新失败，请稍后重试')
    } finally {
      manualRefreshing.value = false
    }
  }

  async function resolveConflictByReload() {
    try {
      externalUpdateBannerVisible.value = false
      await options.reloadExternalItemsAsSnapshot('同步最新服务端配方')
      ElMessage.success('已加载最新配方（之前的本地修改保留在撤销历史中）')
    } catch {
      ElMessage.error('加载最新配方失败，请重试')
    }
  }

  async function handleSyncConflict(info: DraftSyncConflictInfo) {
    if (conflictDialogOpen) return
    conflictDialogOpen = true
    try {
      await ElMessageBox.confirm(
        `${info.message || '这份配方刚刚被外部 Agent 或其他窗口修改过。'}\n\n推荐选择「加载最新配方」：系统会加载最新数据，并把你刚才的本地改动保留在「撤销」上一步。\n若确需覆盖后台修改，请点「保留本地页面」后再确认覆盖。`,
        '检测到后台已有更新',
        {
          type: 'warning',
          confirmButtonText: '加载最新配方（推荐）',
          cancelButtonText: '保留本地页面',
          distinguishCancelAndClose: true
        }
      )
      await resolveConflictByReload()
    } catch (action) {
      if (action === 'cancel') {
        try {
          await ElMessageBox.confirm(
            '警告：强制覆盖将会丢弃外部 Agent 或其他页面刚刚保存的配方改动，确认以当前网页内容覆盖保存吗？',
            '二次确认：强制覆盖后台修改',
            {
              type: 'error',
              confirmButtonText: '确认覆盖后台',
              cancelButtonText: '取消（先看看最新内容）'
            }
          )
          const ok = await options.flushNow({ forceOverwrite: true })
          if (ok) {
            externalUpdateBannerVisible.value = false
            ElMessage.success('已使用当前本地配方覆盖保存')
          }
        } catch {
          externalUpdateBannerVisible.value = true
        }
      } else {
        externalUpdateBannerVisible.value = true
      }
    } finally {
      conflictDialogOpen = false
    }
  }

  return {
    externalUpdateBannerVisible,
    externalUpdateBannerText,
    manualRefreshing,
    checkForExternalDraftUpdates,
    handleVisibilityOrFocus,
    handleManualRefresh,
    resolveConflictByReload,
    handleSyncConflict
  }
}
