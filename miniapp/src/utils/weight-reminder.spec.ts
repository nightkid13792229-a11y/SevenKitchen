import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const subscribeReminderMock = vi.fn()

vi.mock('../api/weight-goal-plan', () => ({
  weightGoalPlanApi: {
    subscribeReminder: (...args: unknown[]) => subscribeReminderMock(...args),
  },
}))

import {
  addWeightCycleToPhoneCalendar,
  requestWeightWechatSubscribe,
} from './weight-reminder'

describe('weight-reminder 客户端工具（P0-1 & P1-1）', () => {
  const showToastMock = vi.fn()
  const addPhoneRepeatCalendarMock = vi.fn()
  const addPhoneCalendarMock = vi.fn()
  const requestSubscribeMessageMock = vi.fn()

  beforeEach(() => {
    vi.clearAllMocks()
    ;(globalThis as any).uni = {
      showToast: showToastMock,
      requestSubscribeMessage: requestSubscribeMessageMock,
    }
    ;(globalThis as any).wx = {
      addPhoneRepeatCalendar: addPhoneRepeatCalendarMock,
      addPhoneCalendar: addPhoneCalendarMock,
      requestSubscribeMessage: requestSubscribeMessageMock,
    }
  })

  afterEach(() => {
    delete (globalThis as any).uni
    delete (globalThis as any).wx
  })

  it('控重期（cycleDays === 7）优先写入每周循环手机日历（repeatInterval: week）', async () => {
    addPhoneRepeatCalendarMock.mockImplementation(({ success }: any) => {
      success?.()
    })

    const ok = await addWeightCycleToPhoneCalendar({
      dogName: '团子',
      directionLabel: '减重',
      cycleDays: 7,
      hour: 9,
    })

    expect(ok).toBe(true)
    expect(addPhoneRepeatCalendarMock).toHaveBeenCalledTimes(1)
    expect(addPhoneRepeatCalendarMock).toHaveBeenCalledWith(
      expect.objectContaining({
        repeatInterval: 'week',
        title: expect.stringContaining('团子'),
      }),
    )
    expect(addPhoneCalendarMock).not.toHaveBeenCalled()
    expect(showToastMock).toHaveBeenCalledWith(
      expect.objectContaining({
        title: expect.stringContaining('每周循环'),
      }),
    )
  })

  it('维持期（cycleDays === 15）绝不写成每周循环，改走单次 addPhoneCalendar 并提示 15 天后单次复称提醒', async () => {
    addPhoneCalendarMock.mockImplementation(({ success }: any) => {
      success?.()
    })

    const ok = await addWeightCycleToPhoneCalendar({
      dogName: '团子',
      directionLabel: '减重',
      cycleDays: 15,
      hour: 20,
    })

    expect(ok).toBe(true)
    expect(addPhoneRepeatCalendarMock).not.toHaveBeenCalled()
    expect(addPhoneCalendarMock).toHaveBeenCalledTimes(1)
    const callArg = addPhoneCalendarMock.mock.calls[0][0]
    expect(callArg.title).toContain('维持期')
    // 验证写入的整点时间戳对应北京时间 20:00（UTC 12:00）
    expect(new Date(callArg.startTime * 1000).getUTCHours()).toBe(12)
    expect(showToastMock).toHaveBeenCalledWith(
      expect.objectContaining({
        title: '已加入手机日历（15 天后单次复称提醒）',
      }),
    )
  })

  it('传 templateId 时同步调起微信订阅授权并回传剩余配额', async () => {
    requestSubscribeMessageMock.mockImplementation(({ success }: any) => {
      void success({ 'tpl-weight-1': 'accept' })
    })
    subscribeReminderMock.mockResolvedValue({
      code: 0,
      data: { remindWechatQuota: 3 },
    })

    const res = await requestWeightWechatSubscribe({
      dogId: 'dog-1',
      templateId: 'tpl-weight-1',
    })

    expect(res).toEqual({ accepted: true, remainingQuota: 3 })
    expect(requestSubscribeMessageMock).toHaveBeenCalledWith(
      expect.objectContaining({ tmplIds: ['tpl-weight-1'] }),
    )
    expect(subscribeReminderMock).toHaveBeenCalledWith('dog-1', { accepted: true })
    expect(showToastMock).toHaveBeenCalledWith(
      expect.objectContaining({ title: '微信称重提醒授权成功' }),
    )
  })

  it('silent 模式下续约成功或缺少模板均不弹 toast，不打扰保存/恢复主流程', async () => {
    const noTpl = await requestWeightWechatSubscribe({
      dogId: 'dog-1',
      templateId: null,
      silent: true,
    })
    expect(noTpl).toEqual({ accepted: false })
    expect(requestSubscribeMessageMock).not.toHaveBeenCalled()
    expect(showToastMock).not.toHaveBeenCalled()

    requestSubscribeMessageMock.mockImplementation(({ success }: any) => {
      void success({ 'tpl-weight-1': 'accept' })
    })
    subscribeReminderMock.mockResolvedValue({
      code: 0,
      data: { remindWechatQuota: 4 },
    })
    const renewed = await requestWeightWechatSubscribe({
      dogId: 'dog-1',
      templateId: 'tpl-weight-1',
      silent: true,
    })
    expect(renewed).toEqual({ accepted: true, remainingQuota: 4 })
    expect(showToastMock).not.toHaveBeenCalled()
  })
})
