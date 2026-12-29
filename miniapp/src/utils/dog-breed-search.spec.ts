import { describe, expect, it } from 'vitest'
import { filterBreedsByKeyword } from './dog-breed-search'

describe('dog-breed-search', () => {
  const breeds = [
    {
      id: 'labrador',
      name: '拉布拉多',
      aliases: ['拉拉', 'Labrador Retriever'],
      sizeCategory: 'LARGE',
    },
    {
      id: 'golden',
      name: '金毛',
      aliases: ['Golden Retriever'],
      sizeCategory: 'LARGE',
    },
    {
      id: 'toy-poodle',
      name: '贵宾犬（玩具）',
      aliases: ['泰迪', '泰迪犬', '玩具贵宾犬', '玩具泰迪', '贵宾犬'],
      sizeCategory: 'SMALL',
      isCommon: true,
    },
    {
      id: 'mini-poodle',
      name: '贵宾犬（迷你）',
      aliases: ['泰迪', '迷你贵宾犬', '小型贵宾犬', '迷你贵宾', '迷你泰迪', '贵宾犬'],
      sizeCategory: 'SMALL',
      isCommon: true,
    },
    {
      id: 'medium-poodle',
      name: '贵宾犬（中型）',
      aliases: ['中型贵宾犬', '中体泰迪', '中体贵宾', '贵宾犬'],
      sizeCategory: 'MEDIUM',
      isCommon: true,
    },
    {
      id: 'giant-poodle',
      name: '贵宾犬（巨型 / 标准）',
      aliases: ['巨贵', '巨型贵宾犬', '标准贵宾犬', '大贵宾', '贵宾犬'],
      sizeCategory: 'LARGE',
      isCommon: true,
    },
    {
      id: 'border-collie',
      name: '边境牧羊犬',
      aliases: ['边牧', '边境牧羊'],
      sizeCategory: 'MEDIUM',
      isCommon: true,
    },
    {
      id: 'mini-schnauzer',
      name: '雪纳瑞（迷你）',
      aliases: ['雪纳瑞', '小型雪纳瑞', '迷你雪纳瑞', '小雪'],
      sizeCategory: 'SMALL',
      isCommon: true,
    },
    {
      id: 'pastoral',
      name: '中华田园犬',
      aliases: ['田园犬', '田园', '土狗', '中华田园', '五黑犬', '五红犬'],
      sizeCategory: 'MEDIUM',
      isCommon: true,
    },
    {
      id: 'malinois',
      name: '比利时马利诺斯（马犬）',
      aliases: ['马犬', '比利时牧羊犬', '马里努阿犬'],
      sizeCategory: 'LARGE',
      isCommon: false,
    },
  ]

  it('returns empty results for blank keywords', () => {
    expect(filterBreedsByKeyword(breeds, '   ')).toEqual([])
  })

  it('matches breed aliases after normalizing spaces and casing', () => {
    expect(
      filterBreedsByKeyword(breeds, ' labrador  retriever ').map(breed => breed.id),
    ).toEqual(['labrador'])
  })

  it('matches governed common breed variants against formal breed names', () => {
    const formalBreeds = [
      {
        id: 'labrador',
        name: '拉布拉多寻回犬',
        aliases: [],
      },
      {
        id: 'golden',
        name: '金毛寻回犬',
        aliases: [],
      },
    ]

    expect(filterBreedsByKeyword(formalBreeds, 'labrador')[0].name).toBe('拉布拉多寻回犬')
    expect(filterBreedsByKeyword(formalBreeds, '拉布拉多犬')[0].name).toBe('拉布拉多寻回犬')
    expect(filterBreedsByKeyword(formalBreeds, '金毛犬')[0].name).toBe('金毛寻回犬')
  })

  it('matches chinese aliases as well as primary breed names', () => {
    expect(filterBreedsByKeyword(breeds, '拉拉').map(breed => breed.id)).toEqual(['labrador'])
    expect(filterBreedsByKeyword(breeds, '金毛').map(breed => breed.id)).toEqual(['golden'])
    expect(filterBreedsByKeyword(breeds, '土狗').map(breed => breed.id)).toEqual(['pastoral'])
    expect(filterBreedsByKeyword(breeds, '马犬').map(breed => breed.id)).toEqual(['malinois'])
  })

  it('returns related poodle breeds when searching teddy terms', () => {
    const ids = filterBreedsByKeyword(breeds, '泰迪').map(breed => breed.id)
    expect(ids).toContain('toy-poodle')
    expect(ids).toContain('mini-poodle')
    expect(ids).toContain('medium-poodle')
    expect(ids).not.toContain('giant-poodle')
  })

  it('matches common shorthand aliases to canonical breed names', () => {
    expect(filterBreedsByKeyword(breeds, '边牧').map(breed => breed.id)).toEqual([
      'border-collie',
    ])
    expect(filterBreedsByKeyword(breeds, '巨贵').map(breed => breed.id)).toEqual([
      'giant-poodle',
    ])
  })

  it('matches bracketed breed names by their family name', () => {
    const ids = filterBreedsByKeyword(breeds, '贵宾犬').map(breed => breed.id)
    expect(ids).toEqual(['mini-poodle', 'toy-poodle', 'medium-poodle', 'giant-poodle'])
  })

  it('tolerates small misspellings for common breeds', () => {
    expect(filterBreedsByKeyword(breeds, '雪纳锐').map(breed => breed.id)).toEqual([
      'mini-schnauzer',
    ])
  })
})
