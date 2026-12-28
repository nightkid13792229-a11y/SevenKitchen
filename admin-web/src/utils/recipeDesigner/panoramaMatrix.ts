import type {
  CatalogTaxonomyPanoramaNode,
  CatalogTaxonomyPanoramaResult,
  CatalogTaxonomyPanoramaSeries
} from '@/types/recipeDesigner'

export interface CrossMatrixCell {
  rowId: string
  rowKindCode: string
  colId: string
  publishedCount: number
  draftCount: number
  isBlank: boolean
  publishedSeries: CatalogTaxonomyPanoramaSeries[]
  draftSeries: CatalogTaxonomyPanoramaSeries[]
}

export interface CrossMatrixRow {
  id: string
  name: string
  kindCode: 'SCENARIO' | 'HEALTH_NEED' | 'SEASON' | string
  kindName?: string
  parentName?: string
  isPinnedDaily?: boolean
  totalPublishedCount: number
  totalDraftCount: number
  cells: Record<string, CrossMatrixCell>
}

export interface CrossMatrixColumn {
  id: string
  name: string
  parentId: string | null
  totalPublishedCount: number
  totalDraftCount: number
}

export interface CrossMatrixResult {
  columns: CrossMatrixColumn[]
  rows: CrossMatrixRow[]
}

export type CrossMatrixRowKindMode = 'ALL' | 'SCENARIO' | 'HEALTH_NEED' | 'SEASON'

export interface CrossMatrixOptions {
  rowKindCode: CrossMatrixRowKindMode
  healthParentId?: string
  proteinParentId?: string
  includeDailyRow?: boolean
}

export const TEMP_CATALOG_NAME_MAX_LENGTH = 12

/**
 * 同维度单选替换，跨维度自由组合；再次点击已选中节点取消勾选。
 */
export function toggleSelectionByKind(
  selectedByKind: Record<string, string>,
  kindCode: string,
  nodeId: string
): Record<string, string> {
  const next = { ...selectedByKind }
  if (next[kindCode] === nodeId) {
    delete next[kindCode]
  } else {
    next[kindCode] = nodeId
  }
  return next
}

/**
 * 生成带需求分类新建通用食谱的临时名称，严格遵循 `Array.from(name).length <= 12` 字符上限。
 */
export function buildInitialCatalogTempName(selectedLabels: string[]): string {
  const prefix = '新食谱'
  const cleaned = [
    ...new Set(
      selectedLabels
        .map((label) =>
          String(label ?? '')
            .split('/')
            .pop()
            ?.trim()
            .replace(/^·+|·+$/g, '') ?? ''
        )
        .filter(Boolean)
    )
  ]
  if (cleaned.length === 0) {
    return '新食谱·待定位'
  }

  let current = prefix
  for (const label of cleaned) {
    const candidate = `${current}·${label}`
    if (Array.from(candidate).length <= TEMP_CATALOG_NAME_MAX_LENGTH) {
      current = candidate
      continue
    }
    const currentChars = Array.from(current)
    const remaining = TEMP_CATALOG_NAME_MAX_LENGTH - currentChars.length - 1
    if (current === prefix) {
      const clipped = Array.from(label)
        .slice(0, Math.max(1, remaining))
        .join('')
        .replace(/·+$/, '')
      return clipped ? `${prefix}·${clipped}` : prefix
    }
    if (remaining >= 2) {
      const clipped = Array.from(label)
        .slice(0, remaining)
        .join('')
        .replace(/·+$/, '')
      return clipped ? `${current}·${clipped}` : current.replace(/·+$/, '')
    }
    break
  }

  const trimmed = current.replace(/·+$/, '')
  return Array.from(trimmed).length <= TEMP_CATALOG_NAME_MAX_LENGTH
    ? trimmed
    : Array.from(trimmed).slice(0, TEMP_CATALOG_NAME_MAX_LENGTH).join('').replace(/·+$/, '')
}

export const MULTI_OR_NO_PROTEIN_COL_ID = '__MULTI_OR_NO_PROTEIN__'

function resolveKindNodes(
  panorama: CatalogTaxonomyPanoramaResult,
  kindCode: string
): CatalogTaxonomyPanoramaNode[] {
  return (panorama.kinds.find((k) => k.code === kindCode)?.nodes ?? []).filter(
    (node) => String((node as { status?: string }).status ?? 'ACTIVE').toUpperCase() !== 'DISABLED'
  )
}

function collectMatchingNodeIds(
  nodes: CatalogTaxonomyPanoramaNode[],
  targetId: string
): Set<string> {
  const ids = new Set<string>([targetId])
  let added = true
  while (added) {
    added = false
    for (const node of nodes) {
      if (node.parentId && ids.has(node.parentId) && !ids.has(node.id)) {
        ids.add(node.id)
        added = true
      }
    }
  }
  return ids
}

/**
 * 构建全景交叉矩阵（口径 3A：格子主数字严格仅统计 PUBLIC 系列，DRAFT 仅作草 N 角标且不消除空白态）。
 */
export function buildCrossMatrix(
  panorama: CatalogTaxonomyPanoramaResult,
  options: CrossMatrixOptions
): CrossMatrixResult {
  const proteinNodes = resolveKindNodes(panorama, 'MAIN_PROTEIN')
  const columnNodes = proteinNodes
    .filter((n) => n.isLeaf)
    .filter((n) => {
      if (!options.proteinParentId) return true
      return n.parentId === options.proteinParentId || n.id === options.proteinParentId
    })
    .slice()
    .sort((a, b) => a.sort - b.sort)

  const columns: CrossMatrixColumn[] = columnNodes.map((n) => ({
    id: n.id,
    name: n.name,
    parentId: n.parentId,
    totalPublishedCount: n.publishedCount ?? 0,
    totalDraftCount: n.draftCount ?? 0
  }))

  const rowDefinitions: Array<{
    id: string
    name: string
    kindCode: 'SCENARIO' | 'HEALTH_NEED' | 'SEASON'
    kindName: string
    parentName?: string
    isPinnedDaily?: boolean
    totalPublishedCount: number
    totalDraftCount: number
    matchSet: Set<string>
  }> = []

  const kindNameOf = (code: string, fallback: string): string =>
    panorama.kinds.find((k) => k.code === code)?.name ?? fallback

  const pushKindLeafRows = (
    kindCode: 'SCENARIO' | 'HEALTH_NEED' | 'SEASON',
    fallbackKindName: string
  ) => {
    const nodes = resolveKindNodes(panorama, kindCode)
    const parentNameMap = new Map(nodes.map((n) => [n.id, n.name]))
    const kindName = kindNameOf(kindCode, fallbackKindName)
    const leafRows = nodes
      .filter((n) => n.isLeaf)
      .filter((n) => {
        if (kindCode === 'HEALTH_NEED' && options.healthParentId) {
          return n.parentId === options.healthParentId || n.id === options.healthParentId
        }
        return true
      })
      .slice()
      .sort((a, b) => a.sort - b.sort)

    for (const rowNode of leafRows) {
      rowDefinitions.push({
        id: rowNode.id,
        name: rowNode.name,
        kindCode,
        kindName,
        parentName: rowNode.parentId ? parentNameMap.get(rowNode.parentId) : undefined,
        totalPublishedCount: rowNode.publishedCount ?? 0,
        totalDraftCount: rowNode.draftCount ?? 0,
        matchSet: collectMatchingNodeIds(nodes, rowNode.id)
      })
    }
  }

  if (options.rowKindCode === 'ALL') {
    pushKindLeafRows('SCENARIO', '场景')
    pushKindLeafRows('HEALTH_NEED', '健康需求')
    pushKindLeafRows('SEASON', '季节')
  } else {
    const scenarioNodes = resolveKindNodes(panorama, 'SCENARIO')
    const dailyNode =
      scenarioNodes.find((n) => n.isLeaf && n.name === '日常主食') ??
      scenarioNodes.find((n) => n.isLeaf)

    const includeDaily = options.includeDailyRow ?? true
    if (includeDaily && options.rowKindCode !== 'SCENARIO' && dailyNode) {
      rowDefinitions.push({
        id: dailyNode.id,
        name: dailyNode.name,
        kindCode: 'SCENARIO',
        kindName: kindNameOf('SCENARIO', '场景'),
        isPinnedDaily: true,
        totalPublishedCount: dailyNode.publishedCount ?? 0,
        totalDraftCount: dailyNode.draftCount ?? 0,
        matchSet: collectMatchingNodeIds(scenarioNodes, dailyNode.id)
      })
    }

    const fallbackLabel =
      options.rowKindCode === 'HEALTH_NEED'
        ? '健康需求'
        : options.rowKindCode === 'SCENARIO'
          ? '场景'
          : '季节'
    pushKindLeafRows(options.rowKindCode, fallbackLabel)
  }

  const colMatchSets = new Map<string, Set<string>>(
    columns.map((c) => [c.id, collectMatchingNodeIds(proteinNodes, c.id)])
  )
  const allActiveProteinIds = new Set<string>()
  for (const s of colMatchSets.values()) {
    for (const id of s) allActiveProteinIds.add(id)
  }

  // 当未按单一主蛋白大类筛选、且存在未挂主蛋白或主蛋白归属多蛋白双拼的系列时，追加「双拼 / 无主蛋白」列防止盲区
  const hasOtherProteinSeries =
    !options.proteinParentId &&
    panorama.series.some((s) => {
      const proteinId = s.nodeIdsByKind?.MAIN_PROTEIN
      return !proteinId || !allActiveProteinIds.has(proteinId)
    })
  if (hasOtherProteinSeries) {
    const otherSeries = panorama.series.filter((s) => {
      const proteinId = s.nodeIdsByKind?.MAIN_PROTEIN
      return !proteinId || !allActiveProteinIds.has(proteinId)
    })
    columns.push({
      id: MULTI_OR_NO_PROTEIN_COL_ID,
      name: '双拼 / 无主蛋白',
      parentId: null,
      totalPublishedCount: otherSeries.filter((s) => s.businessStatus === 'PUBLIC').length,
      totalDraftCount: otherSeries.filter((s) => s.businessStatus !== 'PUBLIC').length
    })
  }

  const rows: CrossMatrixRow[] = rowDefinitions.map((rowDef) => {
    const cells: Record<string, CrossMatrixCell> = {}
    for (const col of columns) {
      const isOtherCol = col.id === MULTI_OR_NO_PROTEIN_COL_ID
      const colMatch = colMatchSets.get(col.id)
      const publishedMap = new Map<string, CatalogTaxonomyPanoramaSeries>()
      const draftMap = new Map<string, CatalogTaxonomyPanoramaSeries>()

      for (const s of panorama.series) {
        const proteinId = s.nodeIdsByKind?.MAIN_PROTEIN
        const rowId = s.nodeIdsByKind?.[rowDef.kindCode]
        if (!rowId || !rowDef.matchSet.has(rowId)) continue
        if (isOtherCol) {
          if (proteinId && allActiveProteinIds.has(proteinId)) continue
        } else {
          if (!proteinId || !colMatch?.has(proteinId)) continue
        }

        if (s.businessStatus === 'PUBLIC') {
          publishedMap.set(s.seriesId, s)
        } else {
          draftMap.set(s.seriesId, s)
        }
      }

      const publishedSeries = Array.from(publishedMap.values())
      const draftSeries = Array.from(draftMap.values())
      const publishedCount = publishedSeries.length
      const draftCount = draftSeries.length

      cells[col.id] = {
        rowId: rowDef.id,
        rowKindCode: rowDef.kindCode,
        colId: col.id,
        publishedCount,
        draftCount,
        isBlank: publishedCount === 0,
        publishedSeries,
        draftSeries
      }
    }

    return {
      id: rowDef.id,
      name: rowDef.name,
      kindCode: rowDef.kindCode,
      kindName: rowDef.kindName,
      ...(rowDef.parentName ? { parentName: rowDef.parentName } : {}),
      ...(rowDef.isPinnedDaily ? { isPinnedDaily: true } : {}),
      totalPublishedCount: rowDef.totalPublishedCount,
      totalDraftCount: rowDef.totalDraftCount,
      cells
    }
  })

  return { columns, rows }
}
