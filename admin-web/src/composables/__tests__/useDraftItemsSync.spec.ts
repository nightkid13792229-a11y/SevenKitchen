import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import type { DesignerItem } from '@/types/recipeDesigner'

vi.mock('element-plus', () => ({
  ElMessage: { error: vi.fn(), warning: vi.fn(), info: vi.fn(), success: vi.fn() }
}))

vi.mock('@/api/recipeDesigner', () => ({
  recipeDesignerApi: {
    syncDraftItems: vi.fn()
  }
}))

import { recipeDesignerApi } from '@/api/recipeDesigner'
import { useDraftItemsSync } from '../useDraftItemsSync'

const syncMock = recipeDesignerApi.syncDraftItems as unknown as ReturnType<typeof vi.fn>

function makeItem(overrides: Partial<DesignerItem> = {}): DesignerItem {
  return {
    id: 'item-1',
    clientKey: 'ck-1',
    ingredientId: 'ing-1',
    nutritionFoodId: 'nf-1',
    weightG: 100,
    includeInAssessment: true,
    preparationMethod: '切丁',
    ...overrides
  }
}

describe('useDraftItemsSync（单飞最新态同步器）', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('连续高频编辑或连点撤销重做，防抖窗口内只同步最终最新态一次', async () => {
    vi.useFakeTimers()
    let currentItems = [makeItem({ weightG: 100 })]
    const onSynced = vi.fn()
    syncMock.mockResolvedValue({
      contentRevision: 2,
      ingredientsRevision: 2,
      changed: true,
      items: currentItems,
      idMap: { 'ck-1': 'item-1' }
    })

    const sync = useDraftItemsSync({
      getDraftId: () => 'draft-1',
      getItems: () => currentItems,
      onSynced
    })
    sync.reset('draft-1', 1, currentItems)

    currentItems = [makeItem({ weightG: 120 })]
    sync.scheduleSync()
    await vi.advanceTimersByTimeAsync(200)
    currentItems = [makeItem({ weightG: 150 })]
    sync.scheduleSync()
    await vi.advanceTimersByTimeAsync(200)
    currentItems = [makeItem({ weightG: 180 })]
    sync.scheduleSync()

    await vi.advanceTimersByTimeAsync(500)
    expect(syncMock).toHaveBeenCalledTimes(1)
    expect(syncMock).toHaveBeenCalledWith('draft-1', {
      expectedIngredientsRevision: 1,
      items: [expect.objectContaining({ id: 'item-1', clientKey: 'ck-1', weightG: 180 })]
    })
    expect(onSynced).toHaveBeenCalledWith(expect.anything(), {
      draftId: 'draft-1',
      isLatest: true
    })
    expect(sync.saveStatus.value).toBe('idle')
  })

  it('500ms 内改了又撤回已落盘态直接短路，不发同步请求', async () => {
    vi.useFakeTimers()
    let currentItems = [makeItem({ weightG: 100 })]
    const sync = useDraftItemsSync({
      getDraftId: () => 'draft-1',
      getItems: () => currentItems,
      onSynced: vi.fn()
    })
    sync.reset('draft-1', 3, currentItems)

    currentItems = [makeItem({ weightG: 200 })]
    sync.scheduleSync()
    expect(sync.saveStatus.value).toBe('pending')

    // 撤回 100g
    currentItems = [makeItem({ weightG: 100 })]
    sync.scheduleSync()
    expect(sync.saveStatus.value).toBe('idle')

    await vi.advanceTimersByTimeAsync(1000)
    expect(syncMock).not.toHaveBeenCalled()
  })

  it('单飞同步中又有新编辑：第一次响应标记 isLatest=false 不覆盖用户输入，并自动续发第二次同步', async () => {
    let currentItems = [makeItem({ weightG: 100 })]
    const onSynced = vi.fn()

    let resolveFirst!: (val: unknown) => void
    syncMock
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveFirst = resolve
          })
      )
      .mockResolvedValueOnce({
        contentRevision: 3,
        ingredientsRevision: 3,
        changed: true,
        items: [makeItem({ id: 'server-1', weightG: 300 })],
        idMap: { 'ck-1': 'server-1' }
      })

    const sync = useDraftItemsSync({
      getDraftId: () => 'draft-1',
      getItems: () => currentItems,
      onSynced
    })
    sync.reset('draft-1', 1, currentItems)

    // 第 1 次修改并立刻 flush
    currentItems = [makeItem({ weightG: 200 })]
    sync.scheduleSync()
    const flushPromise = sync.flushNow()

    // 在途期间用户继续改为 300
    currentItems = [makeItem({ weightG: 300 })]
    sync.scheduleSync()

    // 放行第 1 次响应
    resolveFirst({
      contentRevision: 2,
      ingredientsRevision: 2,
      changed: true,
      items: [makeItem({ id: 'server-1', weightG: 200 })],
      idMap: { 'ck-1': 'server-1' }
    })

    const ok = await flushPromise
    expect(ok).toBe(true)
    expect(syncMock).toHaveBeenCalledTimes(2)
    expect(onSynced).toHaveBeenNthCalledWith(1, expect.anything(), {
      draftId: 'draft-1',
      isLatest: false
    })
    expect(onSynced).toHaveBeenNthCalledWith(2, expect.anything(), {
      draftId: 'draft-1',
      isLatest: true
    })
    expect(sync.serverRevision.value).toBe(3)
  })

  it('409 版本冲突触发 onConflict 且不自动重试；支持 forceOverwrite 强制覆盖', async () => {
    let currentItems = [makeItem({ weightG: 100 })]
    const onConflict = vi.fn()
    syncMock
      .mockRejectedValueOnce({
        response: {
          status: 409,
          data: {
            message: '配方刚刚已被更新',
            currentIngredientsRevision: 8
          }
        }
      })
      .mockResolvedValueOnce({
        contentRevision: 9,
        ingredientsRevision: 9,
        changed: true,
        items: currentItems,
        idMap: { 'ck-1': 'item-1' }
      })

    const sync = useDraftItemsSync({
      getDraftId: () => 'draft-1',
      getItems: () => currentItems,
      onSynced: vi.fn(),
      onConflict
    })
    sync.reset('draft-1', 5, currentItems)

    currentItems = [makeItem({ weightG: 180 })]
    sync.scheduleSync()
    const firstOk = await sync.flushNow()
    expect(firstOk).toBe(false)
    expect(sync.saveStatus.value).toBe('conflict')
    expect(sync.willAutoRetry.value).toBe(false)
    expect(onConflict).toHaveBeenCalledWith({
      message: '配方刚刚已被更新',
      currentIngredientsRevision: 8
    })

    // 用户选择「以本地覆盖」
    const overwriteOk = await sync.flushNow({ forceOverwrite: true })
    expect(overwriteOk).toBe(true)
    expect(syncMock).toHaveBeenLastCalledWith('draft-1', {
      items: [expect.objectContaining({ weightG: 180 })]
    })
    expect(sync.saveStatus.value).toBe('idle')
  })

  it('网络错误自动重试，4xx 校验拒绝止损不重试', async () => {
    vi.useFakeTimers()
    let currentItems = [makeItem({ weightG: 100 })]
    const onRejected = vi.fn()

    syncMock
      .mockRejectedValueOnce(new Error('Network Error'))
      .mockResolvedValueOnce({
        contentRevision: 2,
        ingredientsRevision: 2,
        changed: true,
        items: currentItems,
        idMap: { 'ck-1': 'item-1' }
      })
      .mockRejectedValueOnce({
        response: { status: 400, data: { message: '已发布草稿不能编辑' } }
      })

    const sync = useDraftItemsSync({
      getDraftId: () => 'draft-1',
      getItems: () => currentItems,
      onSynced: vi.fn(),
      onRejected
    })
    sync.reset('draft-1', 1, currentItems)

    currentItems = [makeItem({ weightG: 140 })]
    sync.scheduleSync()
    await vi.advanceTimersByTimeAsync(500)
    expect(sync.saveStatus.value).toBe('error')
    expect(sync.willAutoRetry.value).toBe(true)

    await vi.advanceTimersByTimeAsync(1000)
    expect(sync.saveStatus.value).toBe('idle')

    currentItems = [makeItem({ weightG: 160 })]
    sync.scheduleSync()
    const ok = await sync.flushNow()
    expect(ok).toBe(false)
    expect(sync.saveStatus.value).toBe('error')
    expect(sync.willAutoRetry.value).toBe(false)
    expect(onRejected).toHaveBeenCalledWith('已发布草稿不能编辑', 400)
  })
})
