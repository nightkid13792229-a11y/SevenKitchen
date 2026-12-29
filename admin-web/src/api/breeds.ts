/**
 * 品种管理 API
 * Breed Management API
 */
import api from './index'
import type {
  DogBreed,
  BreedForm,
  CustomBreedStats,
  BreedUsageCheck,
  CustomBreedMergeResult,
  DuplicateBreedMergeResult,
  BreedSearchMissStat,
} from '@/types/breed'

export const breedApi = {
  /**
   * 获取所有系统预定义品种
   */
  list: (): Promise<DogBreed[]> =>
    api.get('/admin/breeds'),

  /**
   * 获取单个品种详情
   */
  getDetail: (id: string): Promise<DogBreed> =>
    api.get(`/admin/breeds/${id}`),

  /**
   * 创建新品种
   */
  create: (data: BreedForm): Promise<DogBreed> =>
    api.post('/admin/breeds', data),

  /**
   * 更新品种
   */
  update: (id: string, data: Partial<BreedForm>): Promise<DogBreed> =>
    api.put(`/admin/breeds/${id}`, data),

  /**
   * 删除品种
   */
  delete: (id: string): Promise<void> =>
    api.delete(`/admin/breeds/${id}`),

  /**
   * 检查品种使用情况
   */
  checkUsage: (id: string): Promise<BreedUsageCheck> =>
    api.get(`/admin/breeds/${id}/usage`),

  /**
   * 获取用户自定义品种统计
   */
  getCustomBreeds: (): Promise<CustomBreedStats[]> =>
    api.get('/admin/breeds/custom-stats'),

  /**
   * 将自定义品种一键归并到目标标准品种（支持 dryRun 预览）
   */
  mergeCustomBreed: (payload: {
    customBreedName: string
    targetBreedId: string
    addAsAlias?: boolean
    dryRun?: boolean
  }): Promise<CustomBreedMergeResult> =>
    api.post('/admin/breeds/custom/merge', payload),

  /**
   * 合并重复标准品种至目标主品种（支持 dryRun 预览）
   */
  mergeDuplicateBreed: (
    sourceBreedId: string,
    payload: { targetBreedId: string; dryRun?: boolean },
  ): Promise<DuplicateBreedMergeResult> =>
    api.post(`/admin/breeds/${sourceBreedId}/merge`, payload),

  /**
   * 获取近 N 天品种搜索无结果词排行
   */
  getSearchMisses: (days = 90, limit = 30): Promise<BreedSearchMissStat[]> =>
    api.get('/admin/breeds/search-misses', { params: { days, limit } }),
}
