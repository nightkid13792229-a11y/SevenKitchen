import { describe, expect, it } from 'vitest'
import drawerSource from '@/views/RecipeDesigner/components/RecipeAgentDrawer.vue?raw'

describe('已确认的方案/选材卡', () => {
  it('确认后不再插入时间线，也不会挂在每条回复下面', () => {
    expect(drawerSource).toContain('!session.value?.planConfirmedAt')
    expect(drawerSource).toContain('!session.value?.selectionConfirmedAt')
    expect(drawerSource).toContain('buildAgentTimeline')
  })
})
