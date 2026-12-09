import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../utils/api', () => ({
  request: vi.fn().mockResolvedValue({ code: 0, message: 'ok', data: [] })
}))

import { request } from '../utils/api'
import {
  deleteDiySheet,
  fetchDiySheetById,
  fetchMyDiySheets,
  updateDiySheetPlan
} from './diy-sheets'

const requestMock = vi.mocked(request)

describe('制作单接口', () => {
  beforeEach(() => requestMock.mockClear())

  it('改分装走 PATCH /user/diy-sheets/:id/plan，错误交给页面展示', async () => {
    await updateDiySheetPlan('sheet-1', [{ packageSpecG: 120, packageCount: 10 }])

    expect(requestMock).toHaveBeenCalledWith(
      expect.objectContaining({
        url: '/user/diy-sheets/sheet-1/plan',
        method: 'PATCH',
        data: { packagePlan: [{ packageSpecG: 120, packageCount: 10 }] },
        suppressErrorToast: true
      })
    )
  })

  it('拉我的制作单列表，用于列表展示与读取当前分装', async () => {
    await fetchMyDiySheets()

    expect(requestMock).toHaveBeenCalledWith(
      expect.objectContaining({
        url: '/user/diy-sheets',
        method: 'GET',
        suppressErrorToast: true
      })
    )
  })

  it('按 ID 拉取单张制作单，静默交给调用页处理错误', async () => {
    await fetchDiySheetById('sheet-42')

    expect(requestMock).toHaveBeenCalledWith(
      expect.objectContaining({
        url: '/user/diy-sheets/sheet-42',
        method: 'GET',
        suppressErrorToast: true
      })
    )
  })

  it('删除制作单走 DELETE /user/diy-sheets/:id', async () => {
    await deleteDiySheet('sheet-42')

    expect(requestMock).toHaveBeenCalledWith(
      expect.objectContaining({
        url: '/user/diy-sheets/sheet-42',
        method: 'DELETE',
        suppressErrorToast: true
      })
    )
  })
})
