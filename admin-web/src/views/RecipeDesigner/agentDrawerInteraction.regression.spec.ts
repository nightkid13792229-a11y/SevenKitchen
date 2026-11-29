import { describe, expect, it } from 'vitest'
import drawer from '@/views/RecipeDesigner/components/RecipeAgentDrawer.vue?raw'

function clean(source: string) {
  return source
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '')
}

/**
 * AI 食谱设计抽屉打开时，左侧配方编辑区必须还能操作。
 *
 * Element Plus 的 drawer 默认会在全屏铺一层容器；即使 modal=false，
 * 那层容器仍然接收鼠标事件，导致左侧点不动。modal-penetrable 会把
 * 外层容器设为 pointer-events:none，只让抽屉面板本身接收事件。
 * 这两个开关必须同时存在，缺一个左侧就又会被挡住。
 */
describe('AI 食谱设计抽屉 · 不遮挡左侧配方编辑', () => {
  const source = clean(drawer)
  const drawerStart = source.indexOf('<el-drawer')
  const openingTag = source.slice(drawerStart, source.indexOf('>', drawerStart) + 1)

  it('抽屉是非模态的，打开时不压暗、不锁页面滚动', () => {
    expect(openingTag).toContain(':modal="false"')
    expect(openingTag).toContain(':lock-scroll="false"')
  })

  it('抽屉外层可穿透，左侧原料区仍能点击和输入', () => {
    expect(openingTag).toContain('modal-penetrable')
  })

  it('点抽屉外面不会误关抽屉', () => {
    expect(openingTag).toContain(':close-on-click-modal="false"')
  })
})
