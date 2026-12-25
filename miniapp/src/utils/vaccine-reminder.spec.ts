import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const reminderSummaryMock = vi.fn()
const subscribeReminderMock = vi.fn()
const fetchVaccineFeatureFlagMock = vi.fn()

vi.mock('../api/vaccines', () => ({
  vaccineApi: {
    reminderSummary: (...args: unknown[]) => reminderSummaryMock(...args),
    subscribeReminder: (...args: unknown[]) => subscribeReminderMock(...args),
  },
}))

vi.mock('./vaccine-feature', () => ({
  fetchVaccineFeatureFlag: (...args: unknown[]) => fetchVaccineFeatureFlagMock(...args),
}))

import {
  fetchVaccineReminderSummaryIfEnabled,
  fetchVaccineReminderSummaryWithFeatureCheck,
  findDogVaccineReminder,
  requestVaccineSubscribe,
  resolvePhoneCalendarTiming,
} from './vaccine-reminder'

describe('vaccine-reminder 客户端工具', () => {
  const showToastMock = vi.fn()
  const showModalMock = vi.fn()
  const openSettingMock = vi.fn()
  const requestSubscribeMessageMock = vi.fn()

  beforeEach(() => {
    vi.clearAllMocks()
    ;(globalThis as any).uni = {
      showToast: showToastMock,
      showModal: showModalMock,
      openSetting: openSettingMock,
      requestSubscribeMessage: requestSubscribeMessageMock,
    }
  })

  afterEach(() => {
    delete (globalThis as any).uni
  })

  it('开关关闭时不发任何疫苗提醒请求（零越权请求）', async () => {
    const res = await fetchVaccineReminderSummaryIfEnabled(false)
    expect(res).toBeNull()
    expect(reminderSummaryMock).not.toHaveBeenCalled()
  })

  it('fetchVaccineReminderSummaryWithFeatureCheck 会先查开关，开关关闭则不拉取提醒摘要', async () => {
    fetchVaccineFeatureFlagMock.mockResolvedValue({ enabled: false, notice: '维护中' })
    const res = await fetchVaccineReminderSummaryWithFeatureCheck()
    expect(res).toBeNull()
    expect(fetchVaccineFeatureFlagMock).toHaveBeenCalledTimes(1)
    expect(reminderSummaryMock).not.toHaveBeenCalled()
  })

  it('开关开启时正常拉取摘要并按 dogId 查找', async () => {
    fetchVaccineFeatureFlagMock.mockResolvedValue({ enabled: true, notice: '' })
    reminderSummaryMock.mockResolvedValue({
      code: 0,
      data: {
        enabled: true,
        templateId: 'tpl-1',
        urgentCount: 1,
        dogs: [{ dogId: 'dog-1', dogName: '豆豆', urgency: 'DUE', needsAttention: true }],
      },
    })
    const summary = await fetchVaccineReminderSummaryWithFeatureCheck()
    expect(summary?.templateId).toBe('tpl-1')
    expect(findDogVaccineReminder(summary, 'dog-1')?.dogName).toBe('豆豆')
    expect(findDogVaccineReminder(summary, 'dog-2')).toBeNull()
  })

  it('手机日历时间计算：已逾期/过去日期自动顺延至明天上午9点，不再写到过去年份', () => {
    const nowMs = Date.UTC(2026, 11, 10, 4, 0, 0) // 北京时间 2026-12-10 12:00
    const overdueTiming = resolvePhoneCalendarTiming('2025-06-01', nowMs)
    expect(overdueTiming).not.toBeNull()
    // 明天北京时间 2026-12-11 09:00 = UTC 2026-12-11 01:00
    expect(overdueTiming!.startTime).toBe(Date.UTC(2026, 11, 11, 1, 0, 0) / 1000)
    expect(overdueTiming!.alarmOffset).toBe(3600)
    expect(overdueTiming!.toastText).toContain('明天上午9点')

    // 10 天后的远期针仍按原日期并提前 3 天提醒
    const futureTiming = resolvePhoneCalendarTiming('2026-12-20', nowMs)
    expect(futureTiming!.startTime).toBe(Date.UTC(2026, 11, 20, 1, 0, 0) / 1000)
    expect(futureTiming!.alarmOffset).toBe(3 * 24 * 3600)
    expect(futureTiming!.toastText).toContain('提前3天')
  })

  it('未配置微信模板时如实提示暂未开通微信推送，不误导也不调订阅接口', async () => {
    const res = await requestVaccineSubscribe({ dogId: 'dog-1', templateId: null })
    expect(res.accepted).toBe(false)
    expect(subscribeReminderMock).not.toHaveBeenCalled()
    expect(showToastMock).toHaveBeenCalledWith(
      expect.objectContaining({
        title: expect.stringContaining('暂未开通微信推送'),
      }),
    )
  })

  it('顾客点允许订阅后同步通知后端并返回最新配额', async () => {
    requestSubscribeMessageMock.mockImplementation(({ success }: any) => {
      void success({ 'tpl-1': 'accept' })
    })
    subscribeReminderMock.mockResolvedValue({
      code: 0,
      data: { remainingQuota: 2 },
    })

    const res = await requestVaccineSubscribe({ dogId: 'dog-1', templateId: 'tpl-1' })
    expect(res).toEqual({ accepted: true, remainingQuota: 2 })
    expect(subscribeReminderMock).toHaveBeenCalledWith('dog-1', {
      templateId: 'tpl-1',
      accepted: true,
    })
  })

  it('拒绝或之前选了不再询问时明确弹窗引导去设置打开通知', async () => {
    requestSubscribeMessageMock.mockImplementation(({ success }: any) => {
      void success({ 'tpl-1': 'reject' })
    })
    subscribeReminderMock.mockResolvedValue({ code: 0, data: { remainingQuota: 0 } })

    const res = await requestVaccineSubscribe({ dogId: 'dog-1', templateId: 'tpl-1' })
    expect(res.accepted).toBe(false)
    expect(showModalMock).toHaveBeenCalledWith(
      expect.objectContaining({
        title: '未开启微信提醒',
        confirmText: '去设置',
      }),
    )
  })

  it('微信接口报错时如实提示错误码；20004 主开关关闭时引导去设置', async () => {
    requestSubscribeMessageMock.mockImplementation(({ fail }: any) => {
      fail({ errCode: 20001, errMsg: 'requestSubscribeMessage:fail invalid template' })
    })
    await requestVaccineSubscribe({ dogId: 'dog-1', templateId: 'tpl-1' })
    expect(showToastMock).toHaveBeenCalledWith(
      expect.objectContaining({ title: expect.stringContaining('20001') }),
    )

    showModalMock.mockClear()
    requestSubscribeMessageMock.mockImplementation(({ fail }: any) => {
      fail({ errCode: 20004, errMsg: 'requestSubscribeMessage:fail main switch off' })
    })
    await requestVaccineSubscribe({ dogId: 'dog-1', templateId: 'tpl-1' })
    expect(showModalMock).toHaveBeenCalledWith(
      expect.objectContaining({ title: '未开启微信提醒' }),
    )
  })

  it('授权成功但后端保存失败时明确提示保存失败', async () => {
    requestSubscribeMessageMock.mockImplementation(({ success }: any) => {
      void success({ 'tpl-1': 'accept' })
    })
    subscribeReminderMock.mockRejectedValue(new Error('network'))

    const res = await requestVaccineSubscribe({ dogId: 'dog-1', templateId: 'tpl-1' })
    expect(res.accepted).toBe(true)
    expect(showToastMock).toHaveBeenCalledWith(
      expect.objectContaining({ title: expect.stringContaining('保存失败') }),
    )
  })
})
