export type TreatPresetCategory =
  | 'freeze_dried'
  | 'jerky'
  | 'dental_chew'
  | 'cheese'
  | 'low_cal_veg'
  | 'custom'

export interface TreatPresetItem {
  key: TreatPresetCategory
  name: string
  shortName: string
  kcalPer100g: number
  singlePieceKcal?: number
}

/**
 * 常见零食快捷换算清单（V3.0 阶段二定稿，本店不售卖零食，纯家长工具）
 * 热量密度参考临床宠物营养常规均值（kcal / 100g）
 */
export const TREAT_PRESET_CATEGORIES: TreatPresetItem[] = [
  { key: 'freeze_dried', name: '纯肉冻干', shortName: '纯肉冻干', kcalPer100g: 410 },
  { key: 'jerky', name: '烘干肉干', shortName: '烘干肉干', kcalPer100g: 335 },
  { key: 'dental_chew', name: '磨牙棒', shortName: '磨牙棒', kcalPer100g: 315, singlePieceKcal: 55 },
  { key: 'cheese', name: '奶酪粒', shortName: '奶酪粒', kcalPer100g: 355 },
  { key: 'low_cal_veg', name: '熟西蓝花/黄瓜', shortName: '低卡果蔬', kcalPer100g: 25 },
  { key: 'custom', name: '自定义包装', shortName: '自定义零食', kcalPer100g: 380 },
]

export interface TreatPortionResult {
  category: TreatPresetCategory
  name: string
  shortName: string
  kcalPer100g: number
  gramsCap: number
  singlePieceAlert: string
}

export function calculateTreatPortionGrams(input: {
  treatKcal: number
  category: TreatPresetCategory
  customKcalPer100g?: number | null
}): TreatPortionResult {
  const item =
    TREAT_PRESET_CATEGORIES.find((entry) => entry.key === input.category) ||
    TREAT_PRESET_CATEGORIES[0]

  const customDensity = Number(input.customKcalPer100g)
  const kcalPer100g =
    item.key === 'custom' && Number.isFinite(customDensity) && customDensity > 0
      ? Math.min(900, Math.max(1, Math.round(customDensity)))
      : item.kcalPer100g

  const safeKcal = Number.isFinite(input.treatKcal) && input.treatKcal > 0 ? input.treatKcal : 0
  const gramsCap =
    safeKcal > 0 && kcalPer100g > 0
      ? Math.max(1, Math.round((safeKcal / kcalPer100g) * 100))
      : 0

  let singlePieceAlert = ''
  if (safeKcal > 0 && item.singlePieceKcal && item.singlePieceKcal > 0) {
    if (safeKcal < item.singlePieceKcal) {
      singlePieceAlert = `1 根小号磨牙棒约 ${item.singlePieceKcal} kcal，已超今日零食额度，建议掰半或隔天喂`
    } else {
      singlePieceAlert = `1 根小号磨牙棒约 ${item.singlePieceKcal} kcal，喂食时需计入今日上限`
    }
  }

  return {
    category: item.key,
    name: item.name,
    shortName: item.shortName,
    kcalPer100g,
    gramsCap,
    singlePieceAlert,
  }
}
