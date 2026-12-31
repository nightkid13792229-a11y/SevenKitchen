import { describe, expect, it } from 'vitest'
import indexSource from '@/views/RecipeDesigner/index.vue?raw'
import menuSource from '@/constants/adminMenu.ts?raw'
import routerSource from '@/router/index.ts?raw'

describe('食谱列表 · 管理员视角整体升级（2026-12-09）', () => {
  it('顶部提供带数字的管理员待办汇总栏与三类业务分流页签', () => {
    expect(indexSource).toContain('kpi-grid')
    expect(indexSource).toContain('全部产品线')
    expect(indexSource).toContain('已上架在售')
    expect(indexSource).toContain('有草稿待发布')
    expect(indexSource).toContain('设计中草稿')
    expect(indexSource).toContain('需补全资料')
    expect(indexSource).toContain('历史私人定制')
    expect(indexSource).toContain('excludePrivateCustom')
  })

  it('卡片宽屏每行 4 列，展示 16:9 封面缩略图、归类标签和无截断阶段短名，并移除旧重复提示', () => {
    expect(indexSource).toContain('grid-template-columns: repeat(4, minmax(0, 1fr))')
    expect(indexSource).toContain('aspect-ratio: 16 / 9')
    expect(indexSource).toContain('card.coverImageUrl')
    expect(indexSource).toContain('缺封面')
    expect(indexSource).toContain('getStageShortLabel')
    expect(indexSource).not.toContain('未发布的阶段可在「发布 / 更新」里查看')
  })

  it('提供卡片 / 表格巡检切换及批量归类、批量清理空草稿操作栏', () => {
    expect(indexSource).toContain('表格巡检')
    expect(indexSource).toContain('batch-action-bar')
    expect(indexSource).toContain('批量归类')
    expect(indexSource).toContain('批量清理空草稿')
    expect(indexSource).toContain('TaxonomyClassifyDialog')
  })

  it('已上架删除先引导下架，未上架删除必须输入完整系列名称才能解锁确认', () => {
    expect(indexSource).toContain('已上架系列不可直接删除')
    expect(indexSource).toContain('去发布管理下架')
    expect(indexSource).toContain('deleteConfirmInput')
    expect(indexSource).toContain(':disabled="!canConfirmDelete"')
  })

  it('发布抽屉跨页点击空白阶段可直接创建并进入编辑器，不再报不在当前列表页', () => {
    expect(indexSource).toContain('LIFE_STAGE_TO_SCENARIO')
    expect(indexSource).not.toContain('这条产品线不在当前列表页')
  })

  it('左侧导航、路由标题与列表主标题统一显示为「食谱&设计」', () => {
    expect(menuSource).toContain("label: '食谱&设计'")
    expect(routerSource).toContain('title: "食谱&设计"')
    expect(indexSource).toContain('<h2>食谱&amp;设计</h2>')
  })

  it('列表页默认按上架优先·首版时间降序排列（CREATED_DESC），重置后仍保持该默认值', () => {
    expect(indexSource).toContain('排序：上架优先 · 首版时间')
    expect(indexSource).toContain("sortBy: 'CREATED_DESC' as RecipeDesignerSeriesSortBy")
    expect(indexSource).toContain("filters.sortBy = 'CREATED_DESC'")
    expect(indexSource).toContain("filters.sortBy !== 'CREATED_DESC'")
  })
})
