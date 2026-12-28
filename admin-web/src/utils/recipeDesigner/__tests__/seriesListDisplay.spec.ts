import { describe, expect, it } from 'vitest'
import {
  buildSeriesStatusNote,
  buildTaxonomyFilterGroups,
  getStageShortLabel,
  getStageTableLabel,
  LIFE_STAGE_TO_SCENARIO,
  resolveSeriesPrimaryAction,
  resolveStageVisualState
} from '@/utils/recipeDesigner/seriesListDisplay'
import type { RecipeDesignerSeriesCard } from '@/types/recipeDesigner'

function makeCard(overrides: Partial<RecipeDesignerSeriesCard> = {}): RecipeDesignerSeriesCard {
  return {
    id: 's1',
    name: '鸭肉南瓜尊享',
    businessStatus: 'PUBLIC',
    publishedStageCount: 5,
    stages: [
      { lifeStage: 'PUPPY_UNDER_14_WEEKS', label: '小于14周龄幼犬', scenario: 'EARLY_GROWTH_REPRODUCTION', status: 'PUBLISHED', recipeId: 'r1' },
      { lifeStage: 'PUPPY_14_WEEKS_PLUS', label: '大于等于14周龄幼犬', scenario: 'LATE_GROWTH', status: 'PUBLISHED', recipeId: 'r2' },
      { lifeStage: 'REPRODUCTION', label: '繁殖期母犬', scenario: 'REPRODUCTION', status: 'PUBLISHED', recipeId: 'r3' },
      { lifeStage: 'LOW_ACTIVITY_ADULT_OR_SENIOR', label: '低能量需求成年犬（95ME）', scenario: 'ADULT_MER_95', status: 'PUBLISHED', recipeId: 'r4' },
      { lifeStage: 'HIGH_ACTIVITY_ADULT', label: '普通成年犬（110ME）', scenario: 'ADULT_MER_110', status: 'PUBLISHED', recipeId: 'r5' }
    ],
    ...overrides
  }
}

describe('seriesListDisplay helpers', () => {
  it('maps all 5 life stages to non-truncated short labels and scenarios', () => {
    expect(getStageShortLabel({ lifeStage: 'PUPPY_UNDER_14_WEEKS', label: '' })).toBe('幼犬<14周')
    expect(getStageShortLabel({ lifeStage: 'PUPPY_14_WEEKS_PLUS', label: '' })).toBe('幼犬≥14周')
    expect(getStageShortLabel({ lifeStage: 'REPRODUCTION', label: '' })).toBe('繁殖期')
    expect(getStageShortLabel({ lifeStage: 'LOW_ACTIVITY_ADULT_OR_SENIOR', label: '' })).toBe('低能成犬')
    expect(getStageShortLabel({ lifeStage: 'HIGH_ACTIVITY_ADULT', label: '' })).toBe('普通成犬')
    expect(getStageTableLabel({ lifeStage: 'HIGH_ACTIVITY_ADULT', label: '' })).toBe('普成')
    expect(LIFE_STAGE_TO_SCENARIO.HIGH_ACTIVITY_ADULT).toBe('ADULT_MER_110')
  })

  it('distinguishes PUBLISHED, PENDING_UPDATE, DRAFT, and BLANK stage states', () => {
    expect(
      resolveStageVisualState({
        lifeStage: 'HIGH_ACTIVITY_ADULT',
        label: '普通成年犬',
        scenario: 'ADULT_MER_110',
        status: 'MODIFIED',
        recipeId: 'r1',
        draftId: 'd1',
        hasPendingUpdate: true
      })
    ).toEqual({ state: 'PENDING_UPDATE', statusText: '待重发' })

    expect(
      resolveStageVisualState({
        lifeStage: 'HIGH_ACTIVITY_ADULT',
        label: '普通成年犬',
        scenario: 'ADULT_MER_110',
        status: 'PUBLISHED',
        recipeId: 'r1',
        draftId: null
      })
    ).toEqual({ state: 'PUBLISHED', statusText: '已发布' })

    expect(
      resolveStageVisualState({
        lifeStage: 'HIGH_ACTIVITY_ADULT',
        label: '普通成年犬',
        scenario: 'ADULT_MER_110',
        status: 'MODIFIED',
        recipeId: null,
        draftId: 'd1'
      })
    ).toEqual({ state: 'DRAFT', statusText: '草稿中' })

    expect(
      resolveStageVisualState({
        lifeStage: 'HIGH_ACTIVITY_ADULT',
        label: '普通成年犬',
        scenario: 'ADULT_MER_110',
        status: 'NOT_DESIGNED',
        recipeId: null,
        draftId: null
      })
    ).toEqual({ state: 'BLANK', statusText: '空白' })
  })

  it('picks accurate primary action buttons for catalog, private custom, and pending update series', () => {
    expect(resolveSeriesPrimaryAction(makeCard({ businessStatus: 'PUBLIC', hasReleaseDraft: false }), 'CATALOG').label).toBe('发布管理')
    expect(resolveSeriesPrimaryAction(makeCard({ businessStatus: 'PUBLIC', hasReleaseDraft: true }), 'CATALOG').label).toBe('发布更新')
    expect(resolveSeriesPrimaryAction(makeCard({ businessStatus: 'DRAFT' }), 'CATALOG').label).toBe('检查并上线')
    expect(resolveSeriesPrimaryAction(makeCard({ businessStatus: 'PRIVATE_CUSTOM' }), 'PRIVATE').label).toBe('查看详情')
  })

  it('builds informative status notes for missing fields, pending updates, and ready drafts', () => {
    expect(
      buildSeriesStatusNote(makeCard({ businessStatus: 'PUBLIC', pendingStageCount: 2 }), 'CATALOG')
    ).toEqual({ text: '2 个阶段有新修改待重新发布', tone: 'primary' })

    expect(
      buildSeriesStatusNote(makeCard({ businessStatus: 'DRAFT', missingFields: ['封面图', '需求归类'] }), 'CATALOG')
    ).toEqual({ text: '缺封面图、需求归类', tone: 'warning' })

    expect(
      buildSeriesStatusNote(makeCard({ businessStatus: 'PUBLIC', publishedStageCount: 5 }), 'CATALOG')
    ).toEqual({ text: '5/5 阶段齐备 · 线上运行中', tone: 'muted' })
  })

  it('flattens taxonomy trees into grouped leaf filter options', () => {
    const groups = buildTaxonomyFilterGroups([
      {
        id: 'k1',
        code: 'MAIN_PROTEIN',
        name: '主蛋白',
        sort: 1,
        rollupSeriesCount: 2,
        nodes: [
          {
            id: 'p1',
            kindId: 'k1',
            parentId: null,
            name: '禽类',
            definition: '禽肉',
            sort: 1,
            status: 'ACTIVE',
            seriesCount: 2,
            rollupSeriesCount: 2,
            children: [
              {
                id: 'n1',
                kindId: 'k1',
                parentId: 'p1',
                name: '鸭肉',
                definition: '低敏',
                sort: 1,
                status: 'ACTIVE',
                seriesCount: 2,
                rollupSeriesCount: 2,
                children: []
              }
            ]
          }
        ]
      }
    ])
    expect(groups).toEqual([
      {
        kindId: 'k1',
        kindName: '主蛋白',
        options: [{ id: 'n1', label: '禽类 › 鸭肉' }]
      }
    ])
  })
})
