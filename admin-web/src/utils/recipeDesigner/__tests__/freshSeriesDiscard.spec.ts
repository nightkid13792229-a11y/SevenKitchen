import { describe, expect, it } from 'vitest'
import {
  clearFreshCreatedSeries,
  getFreshCreatedSeries,
  markFreshCreatedSeries,
  shouldAttemptDiscardFreshSeries
} from '../freshSeriesDiscard'

describe('freshSeriesDiscard · 新建空白食谱退出自动清理追踪', () => {
  it('能够标记、读取并清除新建食谱记录，老食谱不在记录中', () => {
    markFreshCreatedSeries('series-a', '未命名1210-2000', 1000)
    expect(getFreshCreatedSeries('series-a', 2000)).toEqual({
      seriesId: 'series-a',
      initialName: '未命名1210-2000',
      createdAt: 1000
    })
    expect(getFreshCreatedSeries('old-series', 2000)).toBeNull()

    clearFreshCreatedSeries('series-a')
    expect(getFreshCreatedSeries('series-a', 2000)).toBeNull()
  })

  it('分类全景快捷新建的「新食谱·...」名称也能被完整记录', () => {
    markFreshCreatedSeries('series-tax', '新食谱·鳕鱼·日常主食', 1000)
    const record = getFreshCreatedSeries('series-tax', 2000)
    expect(
      shouldAttemptDiscardFreshSeries({
        record,
        isOrderDesign: false,
        itemCount: 0,
        hasPendingChanges: false,
        currentSeriesName: '新食谱·鳕鱼·日常主食'
      })
    ).toBe(true)
    clearFreshCreatedSeries('series-tax')
  })

  it('添加了原料、存在未保存改动、改了名字、或属于订单定制时，不触发丢弃', () => {
    const record = {
      seriesId: 'series-b',
      initialName: '未命名1210-2000',
      createdAt: 1000
    }

    expect(
      shouldAttemptDiscardFreshSeries({
        record: null,
        isOrderDesign: false,
        itemCount: 0,
        hasPendingChanges: false,
        currentSeriesName: '未命名1210-2000'
      })
    ).toBe(false)

    expect(
      shouldAttemptDiscardFreshSeries({
        record,
        isOrderDesign: true,
        itemCount: 0,
        hasPendingChanges: false,
        currentSeriesName: '未命名1210-2000'
      })
    ).toBe(false)

    expect(
      shouldAttemptDiscardFreshSeries({
        record,
        isOrderDesign: false,
        itemCount: 1,
        hasPendingChanges: false,
        currentSeriesName: '未命名1210-2000'
      })
    ).toBe(false)

    expect(
      shouldAttemptDiscardFreshSeries({
        record,
        isOrderDesign: false,
        itemCount: 0,
        hasPendingChanges: true,
        currentSeriesName: '未命名1210-2000'
      })
    ).toBe(false)

    expect(
      shouldAttemptDiscardFreshSeries({
        record,
        isOrderDesign: false,
        itemCount: 0,
        hasPendingChanges: false,
        currentSeriesName: '低脂鸡胸南瓜餐'
      })
    ).toBe(false)
  })
})
