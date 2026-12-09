import { describe, it, expect } from 'vitest'
import type { DesignerItem } from '@/types/recipeDesigner'
import {
  attachItemClientKey,
  computeItemsFingerprint,
  shouldHandleUndoShortcut,
  useRecipeDesignerHistory
} from '../useRecipeDesignerHistory'

function makeItem(overrides: Partial<DesignerItem> = {}): DesignerItem {
  const id = overrides.id ?? 'item-1'
  return attachItemClientKey({
    id,
    clientKey: overrides.clientKey ?? `ck-${id}`,
    name: '鸡胸肉',
    ingredientId: 'ing-1',
    nutritionFoodId: 'nf-1',
    weightG: 100,
    includeInAssessment: true,
    preparationMethod: '切丁',
    preparationMethodLabel: '切丁',
    ...overrides
  })
}

describe('useRecipeDesignerHistory（整表快照撤销/重做）', () => {
  it('新增 → 撤销 → 重做完整还原原料，绝不隐身', () => {
    const history = useRecipeDesignerHistory()
    const itemA = makeItem({ id: 'a', clientKey: 'ck-a', name: '鸡胸肉', weightG: 200 })
    const itemB = makeItem({ id: 'b', clientKey: 'ck-b', name: '南瓜', nutritionFoodId: 'nf-b', weightG: 80 })

    history.reset([itemA])
    expect(history.canUndo.value).toBe(false)

    history.commit([itemA, itemB], { label: '添加 南瓜 80g', affectedKeys: ['ck-b'] })
    expect(history.canUndo.value).toBe(true)
    expect(history.undoLabel.value).toBe('添加 南瓜 80g')

    const undone = history.undo()
    expect(undone?.label).toBe('添加 南瓜 80g')
    expect(undone?.items.map((i) => i.clientKey)).toEqual(['ck-a'])
    expect(history.canRedo.value).toBe(true)
    expect(history.redoLabel.value).toBe('添加 南瓜 80g')

    const redone = history.redo()
    expect(redone?.label).toBe('添加 南瓜 80g')
    expect(redone?.items.map((i) => i.clientKey)).toEqual(['ck-a', 'ck-b'])
    expect(redone?.items[1]?.weightG).toBe(80)
  })

  it('拖拽排序 + 删除 + 撤销删除 + 撤销排序：精准恢复原位与排序，不受 serverId 变化影响', () => {
    const history = useRecipeDesignerHistory()
    const a = makeItem({ id: 'a', clientKey: 'ck-a', name: '鸡胸肉' })
    const b = makeItem({ id: 'b', clientKey: 'ck-b', name: '南瓜', nutritionFoodId: 'nf-b' })
    const c = makeItem({ id: 'c', clientKey: 'ck-c', name: '蓝莓', nutritionFoodId: 'nf-c' })

    history.reset([a, b, c])
    // 1. 拖拽排序：[a, b, c] -> [c, a, b]
    history.commit([c, a, b], { label: '调整原料顺序', affectedKeys: ['ck-c'] })
    // 2. 删除 a：[c, b]
    history.commit([c, b], { label: '删除 鸡胸肉 100g', affectedKeys: ['ck-a'] })
    // 3. 撤销删除 a → 精准插回第 2 位 [c, a, b]
    const afterUndoDelete = history.undo()
    expect(afterUndoDelete?.items.map((i) => i.clientKey)).toEqual(['ck-c', 'ck-a', 'ck-b'])
    // 4. 服务端重建 a 后拿到全新 serverId = 'a-v2'，静默回填所有快照
    history.applyServerIdMap({ 'ck-a': 'a-v2', 'ck-b': 'b', 'ck-c': 'c' })
    // 5. 再撤销排序 → 精准回到 [a, b, c]，且 a 的 id 已同步更新为 'a-v2'
    const afterUndoReorder = history.undo()
    expect(afterUndoReorder?.items.map((i) => i.clientKey)).toEqual(['ck-a', 'ck-b', 'ck-c'])
    expect(afterUndoReorder?.items[0]?.id).toBe('a-v2')
  })

  it('过滤空步骤：无实质变更时不入栈、也不清空重做分支', () => {
    const history = useRecipeDesignerHistory()
    const a = makeItem({ id: 'a', clientKey: 'ck-a', weightG: 100 })
    const aEdited = makeItem({ id: 'a', clientKey: 'ck-a', weightG: 150 })

    history.reset([a])
    history.commit([aEdited], { label: '修改用量' })
    history.undo()
    expect(history.canRedo.value).toBe(true)

    // 原地未变更（例如拖拽没换位或克数未变）
    const res = history.commit([makeItem({ id: 'a', clientKey: 'ck-a', weightG: 100 })], {
      label: '空步骤'
    })
    expect(res.recorded).toBe(false)
    expect(history.canUndo.value).toBe(false)
    expect(history.canRedo.value).toBe(true)
  })

  it('1.5s 内同一原料连续改克数合并为一步；改回原值自动消去；撤销后打破合并窗口', () => {
    const history = useRecipeDesignerHistory({ weightMergeWindowMs: 1500 })
    const base = makeItem({ id: 'a', clientKey: 'ck-a', weightG: 100 })
    history.reset([base])

    const buildLabel = (prev: DesignerItem[], next: DesignerItem[]) =>
      `修改 鸡胸肉 用量 ${prev[0]!.weightG}g → ${next[0]!.weightG}g`

    // 100 -> 120 -> 150（1.5s 内合并）
    history.commit([makeItem({ id: 'a', clientKey: 'ck-a', weightG: 120 })], {
      label: '修改 鸡胸肉 用量 100g → 120g',
      mergeKey: 'weight:ck-a',
      mergeLabelBuilder: buildLabel,
      now: 1000
    })
    const merged = history.commit([makeItem({ id: 'a', clientKey: 'ck-a', weightG: 150 })], {
      label: '修改 鸡胸肉 用量 120g → 150g',
      mergeKey: 'weight:ck-a',
      mergeLabelBuilder: buildLabel,
      now: 1800
    })
    expect(merged.merged).toBe(true)
    expect(history.undoCount.value).toBe(1)
    expect(history.undoLabel.value).toBe('修改 鸡胸肉 用量 100g → 150g')

    // 1.5s 内改回 100g：自动消去该步，不残留 100 → 100 空步骤
    const reverted = history.commit([makeItem({ id: 'a', clientKey: 'ck-a', weightG: 100 })], {
      label: '修改 鸡胸肉 用量 150g → 100g',
      mergeKey: 'weight:ck-a',
      mergeLabelBuilder: buildLabel,
      now: 2200
    })
    expect(reverted.revertedToPrev).toBe(true)
    expect(history.undoCount.value).toBe(0)

    // 撤销 + 重做后立即再改（即使 <1.5s）必须新开一步，绝不并入旧节点
    history.commit([makeItem({ id: 'a', clientKey: 'ck-a', weightG: 130 })], {
      label: '100→130',
      mergeKey: 'weight:ck-a',
      now: 3000
    })
    history.undo()
    history.redo()
    const afterTravel = history.commit([makeItem({ id: 'a', clientKey: 'ck-a', weightG: 140 })], {
      label: '130→140',
      mergeKey: 'weight:ck-a',
      now: 3200
    })
    expect(afterTravel.merged).toBe(false)
    expect(history.undoCount.value).toBe(2)
  })

  it('超过步数上限自动淘汰最早记录，保留最新 N 步', () => {
    const history = useRecipeDesignerHistory({ limit: 3 })
    history.reset([makeItem({ weightG: 0 })])
    for (let i = 1; i <= 5; i += 1) {
      history.commit([makeItem({ weightG: i * 10 })], { label: `步 ${i}` })
    }
    expect(history.undoCount.value).toBe(3)
    expect(history.undo()?.label).toBe('步 5')
    expect(history.undo()?.label).toBe('步 4')
    expect(history.undo()?.label).toBe('步 3')
    expect(history.undo()).toBeNull()
  })

  it('computeItemsFingerprint 忽略数据库 id 变更，确保回填新 id 不被误判为内容改动', () => {
    const a1 = makeItem({ id: 'old-id', clientKey: 'ck-1', weightG: 200 })
    const a2 = makeItem({ id: 'new-server-id', clientKey: 'ck-1', weightG: 200 })
    expect(computeItemsFingerprint([a1])).toBe(computeItemsFingerprint([a2]))
  })

  it('applyServerIdMap 同时补齐服务端自动带出的预处理文案与补剂落库 targetValue', () => {
    const history = useRecipeDesignerHistory()
    const food = makeItem({
      id: 'ck-food',
      clientKey: 'ck-food',
      nutritionFoodId: 'nf-food',
      preparationMethod: undefined,
      preparationMethodLabel: null
    })
    const supp = makeItem({
      id: 'ck-supp',
      clientKey: 'ck-supp',
      nutritionFoodId: 'nf-supp',
      preparationMethod: undefined,
      supplementTargets: [
        { fieldPath: 'minerals.iodine', label: '碘', unit: 'μg', targetValue: null }
      ]
    })

    history.reset([])
    history.commit([food, supp], { label: '添加原料与补剂' })

    const enrichedMap = new Map<string, DesignerItem>([
      [
        'srv-food',
        makeItem({
          id: 'srv-food',
          nutritionFoodId: 'nf-food',
          preparationMethod: '去皮切丁',
          preparationMethodLabel: '去皮切丁'
        })
      ],
      [
        'srv-supp',
        makeItem({
          id: 'srv-supp',
          nutritionFoodId: 'nf-supp',
          nutrientTargetKey: 'iodine',
          nutrientTargetValue: 918,
          supplementTargets: [
            { fieldPath: 'minerals.iodine', label: '碘', unit: 'μg', targetValue: 918 }
          ]
        })
      ]
    ])

    history.applyServerIdMap(
      { 'ck-food': 'srv-food', 'ck-supp': 'srv-supp' },
      enrichedMap
    )

    // 撤销再重做后，自动预处理与补剂落库 targetValue 必须完整保留
    history.undo()
    const redone = history.redo()
    expect(redone?.items[0]?.id).toBe('srv-food')
    expect(redone?.items[0]?.preparationMethod).toBe('去皮切丁')
    expect(redone?.items[1]?.nutrientTargetValue).toBe(918)
    expect(redone?.items[1]?.supplementTargets?.[0]?.targetValue).toBe(918)
  })
})

describe('shouldHandleUndoShortcut（快捷键精准防误触）', () => {
  it('在主编辑区支持 Cmd/Ctrl+Z、Cmd/Ctrl+Shift+Z 与 Ctrl+Y', () => {
    expect(shouldHandleUndoShortcut({ metaKey: true, key: 'z' })).toBe('undo')
    expect(shouldHandleUndoShortcut({ ctrlKey: true, key: 'Z' })).toBe('undo')
    expect(shouldHandleUndoShortcut({ metaKey: true, shiftKey: true, key: 'z' })).toBe('redo')
    expect(shouldHandleUndoShortcut({ ctrlKey: true, key: 'y' })).toBe('redo')
  })

  it('输入框、文本域、contenteditable、输入法合成态及可见遮罩弹窗下全部放行', () => {
    expect(
      shouldHandleUndoShortcut({
        metaKey: true,
        key: 'z',
        target: { tagName: 'INPUT' } as unknown as EventTarget
      })
    ).toBeNull()
    expect(
      shouldHandleUndoShortcut({
        ctrlKey: true,
        key: 'z',
        target: { tagName: 'TEXTAREA' } as unknown as EventTarget
      })
    ).toBeNull()
    expect(
      shouldHandleUndoShortcut({
        metaKey: true,
        key: 'z',
        target: { tagName: 'DIV', isContentEditable: true } as unknown as EventTarget
      })
    ).toBeNull()
    expect(
      shouldHandleUndoShortcut({
        metaKey: true,
        key: 'z',
        isComposing: true
      })
    ).toBeNull()
    expect(
      shouldHandleUndoShortcut(
        { metaKey: true, key: 'z' },
        { hasBlockingOverlay: () => true }
      )
    ).toBeNull()
    expect(
      shouldHandleUndoShortcut({ metaKey: true, key: 'z' }, { blocked: true })
    ).toBeNull()
  })
})
