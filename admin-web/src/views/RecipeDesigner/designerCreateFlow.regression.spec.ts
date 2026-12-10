import { describe, expect, it } from 'vitest'
// 用 Vite 的 `?raw` 读源码：admin-web 的 vitest 是 node 环境，
// 没有 jsdom/test-utils，页面接线只能锁源码（与 designerMultiProgress 同一做法）。
import designer from '@/views/RecipeDesigner/index.vue?raw'
import editor from '@/views/RecipeDesigner/Editor.vue?raw'
import catalogPanorama from '@/views/RecipeDesigner/components/CatalogPanoramaView.vue?raw'
import releaseDrawer from '@/views/RecipeDesigner/components/SeriesReleaseDrawer.vue?raw'
import nameField from '@/views/RecipeDesigner/components/AiNameField.vue?raw'

describe('食谱设计器 · 新建食谱（一键创建 + 空白退出自动不保存）', () => {
  it('按钮叫「新建食谱」，不再有创建弹窗，直接一键创建并记录新建追踪', () => {
    expect(designer).toContain('新建食谱')
    expect(designer).not.toContain('新建设计系列')
    expect(designer).not.toContain('openCreateSeriesModal')
    expect(designer).not.toContain('createModalVisible')
    expect(designer).not.toContain('新建产品线食谱')
    expect(designer).toContain('@click="createSeries"')
    expect(designer).toContain('markFreshCreatedSeries')
  })

  it('分类全景快捷新建也会标记新建追踪，退出未改原料时可自动丢弃', () => {
    expect(catalogPanorama).toContain('markFreshCreatedSeries')
  })

  it('编辑器离开路由或关闭标签页时，会检查并自动清理刚新建的空白食谱', () => {
    expect(editor).toContain('onBeforeRouteLeave')
    expect(editor).toContain('shouldAttemptDiscardFreshSeries')
    expect(editor).toContain('discardEmptySeries')
    expect(editor).toContain('discardEmptySeriesKeepalive')
    expect(editor).toContain("window.addEventListener('pagehide', handlePageHide)")
  })

  it('从订单入口带入参考爱犬并自动推断默认阶段，但不弹窗', () => {
    expect(designer).toContain('pendingReferenceDogId')
    expect(designer).toContain('await dogApi.getDetail(dogId)')
    expect(designer).toContain('resolveDogScenarioFromDetail')
    expect(designer).not.toContain('createModalVisible')
  })

  it('创建时自动生成可识别的临时名称', () => {
    expect(designer).toContain('buildTemporarySeriesName')
    expect(designer).toContain('isTemporarySeriesName(card.name)')
  })
})

describe('系列发布 · 临时系列名称守卫', () => {
  // 2026-10-27：原来这条守卫挂在 Publish.vue 上，而那个页面没有任何入口、
  // 从来没被打开过 —— 等于规则从未生效。现在搬到真正在用的「系列发布」抽屉。
  it('临时名称会显示警告', () => {
    expect(releaseDrawer).toContain('isTemporaryName')
    expect(releaseDrawer).toContain('还是临时名称，不能发布')
  })

  it('命名组件在失焦时自动保存，不再有单独的「保存名称」按钮', () => {
    expect(nameField).toContain('commitTypedName')
    expect(releaseDrawer).not.toContain('保存名称')
  })
})
