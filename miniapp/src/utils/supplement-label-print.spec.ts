import { describe, expect, it } from 'vitest'
import {
  PRINT_TIMEOUT_MS,
  buildLabelPositionText,
  buildPrintProgressTitle,
  classifyLabelPrintError,
  describeLabelLoadError,
  describeLabelPrintFailure,
} from './supplement-label-print'

/**
 * 补剂标签打印页的错误文案规则。
 *
 * 这一页的成败全在"话说清楚没有"：
 *   · 后端拒绝时必须原样透传，不能吞成「加载失败」
 *   · 打印失败必须分清 未连接 / 图片没生成 / 超时，三种情况现场要做的事完全不同
 */
describe('supplement label load errors', () => {
  it('原样透传后端文案', () => {
    const backendError = new Error('订单状态不允许打印标签')

    expect(describeLabelLoadError(backendError)).toBe('订单状态不允许打印标签')
  })

  it('网络层失败才由前端组织文案', () => {
    expect(describeLabelLoadError({ errMsg: 'request:fail timeout' })).toContain('超时')
    expect(describeLabelLoadError({ errMsg: 'request:fail' })).toContain('网络')
    expect(describeLabelLoadError(undefined)).toBe('标签图片加载失败，请重试')
  })
})

describe('supplement label print progress text', () => {
  it('进度按"第几张/共几张"报，现场核对到第几张一眼能对上', () => {
    expect(buildPrintProgressTitle(0, 12)).toBe('打印中 1/12')
    expect(buildPrintProgressTitle(2, 12)).toBe('打印中 3/12')
    expect(buildLabelPositionText(2, 12)).toBe('第 3 张 / 共 12 张')
  })
})

describe('supplement label print failures', () => {
  it('分清"未连接打印机 / 图片生成失败 / 打印超时"三件不同的事', () => {
    expect(classifyLabelPrintError(new Error('打印机未连接'), 100)).toBe('not-connected')
    expect(classifyLabelPrintError(new Error('保存图片文件失败'), 100)).toBe('image-missing')
    expect(classifyLabelPrintError(new Error('SDK忙:打印任务启动失败,请稍后重试'), 100)).toBe(
      'printer-busy',
    )
    expect(classifyLabelPrintError(new Error('Canvas参数缺失，请刷新页面后重试'), 100)).toBe(
      'canvas-missing',
    )
    expect(classifyLabelPrintError(new Error('画布读取图片失败：画布像素为空'), 100)).toBe(
      'canvas-missing',
    )
    expect(classifyLabelPrintError(new Error('打印机报错：缺纸'), 100)).toBe('printer-error')
    expect(classifyLabelPrintError(new Error('打印超时：未收到打印机出纸确认'), 100)).toBe('timeout')
    expect(classifyLabelPrintError(new Error('打印中途打印机蓝牙断开，请重连后重试'), 100)).toBe(
      'not-connected',
    )
    expect(classifyLabelPrintError(null, PRINT_TIMEOUT_MS)).toBe('timeout')
    expect(classifyLabelPrintError(new Error('未知错误'), 500)).toBe('unknown')
  })

  it('每种失败的标题和下一步都不一样', () => {
    const notConnected = describeLabelPrintFailure('not-connected', 0, 12)
    const imageMissing = describeLabelPrintFailure('image-missing', 0, 12)
    const timeout = describeLabelPrintFailure('timeout', 0, 12)
    const printerError = describeLabelPrintFailure('printer-error', 0, 12, '打印机报错：缺纸')

    expect(notConnected.title).toBe('打印机未连接')
    expect(notConnected.hint).toContain('连接打印机')

    expect(imageMissing.title).toBe('图片生成失败')
    expect(imageMissing.hint).toContain('重新加载')

    expect(timeout.title).toBe('打印超时')
    // 超时的关键动作：先看出纸没有，而不是无脑重打
    expect(timeout.hint).toContain('出纸')
    expect(timeout.hint).toContain('补打这一张')

    expect(printerError.title).toBe('打印机异常')
    expect(printerError.hint).toContain('缺纸')
  })

  it('带上第几张和原始错误，方便定位是哪一张、为什么', () => {
    const failure = describeLabelPrintFailure('unknown', 2, 12, 'some raw error')

    expect(failure.hint).toContain('第 3 张 / 共 12 张')
    expect(failure.detail).toBe('some raw error')
  })
})
