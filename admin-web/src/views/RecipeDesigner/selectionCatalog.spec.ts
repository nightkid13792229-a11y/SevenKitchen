import { describe, expect, it } from 'vitest'
import { sameSelectionCatalog } from './selectionCatalog'

/**
 * 抽屉运行中每 1.5 秒刷新一次会话，selection 每次都是新对象。
 * 只有清单成员真的变了才该重置勾选；成员没变时要保留用户取消的勾。
 */
describe('选材清单成员比较', () => {
  it('成员相同、顺序不同也算没变', () => {
    expect(sameSelectionCatalog(['大米', '鲭鱼'], ['鲭鱼', '大米'])).toBe(true)
  })

  it('少了一项就认为清单变了', () => {
    expect(sameSelectionCatalog(['大米', '鲭鱼'], ['大米'])).toBe(false)
  })

  it('换了一项也认为清单变了', () => {
    expect(sameSelectionCatalog(['大米', '鲭鱼'], ['大米', '青花鱼'])).toBe(false)
  })

  it('同名数量变了也算清单变了', () => {
    expect(sameSelectionCatalog(['大米', '大米'], ['大米', '鲭鱼'])).toBe(false)
  })
})
