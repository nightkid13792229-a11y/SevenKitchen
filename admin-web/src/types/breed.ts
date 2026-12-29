/**
 * Breed Management Types
 * 品种管理相关类型定义
 */

import { DogSizeCategory } from './dog'
export { DogSizeCategory } from './dog'

/**
 * 系统预定义品种
 * 对应数据库 DogBreed 表
 */
export interface DogBreed {
  id: string
  name: string
  aliases: string[]
  profileCount: number
  sizeCategory: DogSizeCategory
  growthCurveType: string
  adultAgeMonths: number
  seniorAgeYears: number
  averageAdultWeightKg: number | null
  isCommon?: boolean
  bcsScoreMap?: number[]
  createdAt: string
  updatedAt: string
}

/**
 * 品种表单数据（用于创建/编辑）
 */
export interface BreedForm {
  id?: string
  name: string
  aliases: string[]
  sizeCategory: DogSizeCategory
  growthCurveType?: string
  adultAgeMonths: number
  seniorAgeYears: number
  averageAdultWeightKg: number
  isCommon?: boolean
  bcsScoreMap?: number[]
}

/**
 * 用户自定义品种统计
 * 从 Dog 表聚合查询得出
 */
export interface CustomBreedStats {
  breedName: string
  usageCount: number
  firstUsedAt: string
  avgWeight: number
  estimatedSizeCategory: DogSizeCategory
}

/**
 * 品种使用情况检查结果
 */
export interface BreedUsageCheck {
  count: number
  dogs: Array<{
    id: string
    name: string
    ownerId: string
  }>
}

/**
 * 自定义品种一键归并结果（含 dryRun 预览）
 */
export interface CustomBreedMergeResult {
  customBreedName: string
  targetBreedId: string
  targetBreedName: string
  affectedDogCount: number
  orderedDogCount: number
  stageFlipCount?: number
  kcalDeltaCount?: number
  orderedAnomalyCount?: number
  aliasAdded: boolean
  dryRun: boolean
  sampleDogs: Array<{
    id: string
    name: string
    currentWeightKg: number
    sizeClassOverride: string | null
    orderCount: number
  }>
}

/**
 * 重复品种合并结果（含 dryRun 预览）
 */
export interface DuplicateBreedMergeResult {
  sourceBreedId: string
  sourceBreedName: string
  targetBreedId: string
  targetBreedName: string
  affectedDogCount: number
  orderedDogCount: number
  stageFlipCount?: number
  kcalDeltaCount?: number
  orderedAnomalyCount?: number
  mergedAliases: string[]
  dryRun: boolean
}

/**
 * 品种搜索无结果词统计
 */
export interface BreedSearchMissStat {
  keyword: string
  searchCount: number
  lastSearchedAt: string
}
