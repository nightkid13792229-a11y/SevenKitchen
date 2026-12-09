import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

describe('diy sheet list regressions', () => {
  const pageSource = readFileSync(
    resolve(process.cwd(), 'src/pages/diy-sheet-list/index.vue'),
    'utf-8',
  )
  const helpersSource = readFileSync(
    resolve(process.cwd(), 'src/pages/diy-sheet-list/helpers.ts'),
    'utf-8',
  )
  const pagesJsonSource = readFileSync(
    resolve(process.cwd(), 'src/pages.json'),
    'utf-8',
  )

  it('carries persisted package plans and sheetId back into the DIY sheet page', () => {
    expect(pageSource).toContain('buildDiySheetDetailUrl(sheet)')
    expect(helpersSource).toContain('sheetId=${encodeURIComponent(sheet.id)}')
    expect(helpersSource).toContain('const serializedPlan = JSON.stringify(packagePlan)')
    expect(helpersSource).toContain('packagePlan=${encodeURIComponent(serializedPlan)}')
  })

  it('uses fixed 16:9 recipe cover thumbnail, simplified card facts, and removes redundant copy', () => {
    const templateSource = pageSource.slice(0, pageSource.indexOf('<script setup'))

    expect(pageSource).toContain('width: 216rpx;')
    expect(pageSource).toContain('height: 122rpx;')
    expect(pageSource).toContain('aspect-ratio: 16 / 9')
    expect(pageSource).toContain('getRecipeCoverImageUrl')
    expect(templateSource).toContain('resolveCoverUrl(sheet)')
    expect(templateSource).toContain('cover-placeholder')
    expect(templateSource).toContain('已下单存档')
    expect(templateSource).toContain('本单总重')
    expect(templateSource).toContain('分装方案')
    expect(templateSource).toContain('调整份量')
    expect(templateSource).toContain('查看制作单')
    expect(templateSource).not.toContain('page-header')
    expect(templateSource).not.toContain('可查看采购与步骤')
    expect(templateSource).not.toContain('每餐：')
    expect(templateSource).not.toContain('每日：')
  })

  it('supports pull-down refresh, onShow refresh, request sequencing, and explicit error retry state', () => {
    expect(pageSource).toContain('onPullDownRefresh')
    expect(pageSource).toContain('onShow')
    expect(pageSource).toContain('requestSeq')
    expect(pageSource).toContain('重新加载')
    expect(pageSource).toContain('loadError && sheetList.length === 0')

    const parsedPages = JSON.parse(pagesJsonSource)
    const subPkg = parsedPages.subPackages.find(
      (pkg: { root: string }) => pkg.root === 'pages/diy-sheet-list',
    )
    expect(subPkg?.pages?.[0]?.style?.enablePullDownRefresh).toBe(true)
  })
})
