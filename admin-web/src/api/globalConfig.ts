/**
 * 全局配置管理API
 */
import api from './index';

export interface GlobalConfig {
  id: string;
  laborHourlyRate: number;
  minOrderWeightG?: number;

  /** 车间完工时是否自动按配方扣减原料库存（默认关闭，需先盘点） */

  autoDeductInventoryOnProduction?: boolean;
  /** 发货/备货分装时是否自动扣包材（默认关闭，需先做包材期初） */
  packagingDeductionEnabled?: boolean;
  /** 日采也按净额下单（默认关） */
  dailyNetOrderingEnabled?: boolean;
  /** 净额影子模式：只记日志不改下单（默认关） */
  inventoryNetShadowEnabled?: boolean;
  defaultBatchCapacityG: number;
  minPotWeightG: number;
  targetMargin: number;
  overheadCostPerKg: number;
  targetBatchUtilization: number;
  supplementLossRate: number;
  /**
   * 内部生产损耗系数（1–2 的系数，1.07 = 损耗 7%）。
   *
   * 只用于新建定制食谱时写进食谱；已有食谱与交付快照保持原值。
   */
  productionLossRate: number;
  /** 15天装标准备餐周期折扣率（0.50–1.00，默认 0.98 即 98 折） */
  cycle15DiscountRate?: number;
  /** 30天装标准备餐周期折扣率（0.50–1.00，默认 0.95 即 95 折） */
  cycle30DiscountRate?: number;
  ingredientPriceAutoApproveThreshold: number;
  defaultProductLabelId: string | null;
  defaultIcePackId: string | null;
  defaultShippingTemplateId: string | null;
  packageExampleImageUrl: string | null;
  shippingCompanyLogoUrl: string | null;
  homeHeaderBgImageUrl: string | null;
  diySheetHeaderBgImageUrl: string | null;
  paymentTimeoutMinutes: number;
  equipmentRecommendations: EquipmentRecommendation[] | null;
  /** 疫苗板块总开关（关闭后小程序隐藏疫苗板块并停止提醒） */
  vaccineFeatureEnabled?: boolean;
  /** 疫苗板块关闭时展示给顾客的说明文案 */
  vaccineFeatureNotice?: string | null;
  /** 疫苗到期微信订阅消息模板编号（留空时回退环境变量或鲜食排期模板） */
  wechatTemplateVaccineReminder?: string | null;
  /** 复诊提醒微信订阅消息模板编号（留空时回退疫苗提醒或鲜食排期模板） */
  wechatTemplateFollowUpReminder?: string | null;
  /** 体重称重提醒微信订阅消息模板编号（留空时回退疫苗提醒或鲜食排期模板） */
  wechatTemplateWeightReminder?: string | null;
}

export interface EquipmentRecommendation {
  id: string;
  name: string;
  brand: string;
  specification: string;
  reason: string;
  imageUrl: string | null;
  purchaseLinkType: 'external' | 'miniprogram';
  purchaseLink: string;
}

export type GlobalConfigUpdate = Partial<GlobalConfig>;

export const globalConfigApi = {
  /**
   * 获取全局配置
   */
  get: (): Promise<GlobalConfig> =>
    api.get('/admin/global-config'),

  /**
   * 更新全局配置
   * @param data 更新数据
   */
  update: (data: GlobalConfigUpdate): Promise<GlobalConfig> =>
    api.put('/admin/global-config', data),

  /**
   * 上传食品真空袋示例图
   * @param file 图片文件
   */
  uploadPackageImage: async (file: File): Promise<{ url: string; key: string }> => {
    const formData = new FormData();
    formData.append('file', file);

    return api.post<{
      url: string;
      key: string;
    }>('/admin/upload-package-image', formData, {
      headers: {
        'Content-Type': 'multipart/form-data',
      },
    });
  },

  /**
   * 上传快递公司logo
   * @param file 图片文件
   */
  uploadShippingLogo: async (file: File): Promise<{ url: string; key: string }> => {
    const formData = new FormData();
    formData.append('file', file);

    return api.post<{
      url: string;
      key: string;
    }>('/admin/upload-shipping-logo', formData, {
      headers: {
        'Content-Type': 'multipart/form-data',
      },
    });
  },

  /**
   * 上传首页头部背景图
   * @param file 图片文件
   */
  uploadHomeHeaderBg: async (file: File): Promise<{ url: string; key: string }> => {
    const formData = new FormData();
    formData.append('file', file);

    return api.post<{
      url: string;
      key: string;
    }>('/admin/upload-home-header-bg', formData, {
      headers: {
        'Content-Type': 'multipart/form-data',
      },
    });
  },

  /**
   * 上传DIY制作单头部背景图
   * @param file 图片文件
   */
  uploadDiySheetHeaderBg: async (file: File): Promise<{ url: string; key: string }> => {
    const formData = new FormData();
    formData.append('file', file);

    return api.post<{
      url: string;
      key: string;
    }>('/admin/upload-diy-sheet-header-bg', formData, {
      headers: {
        'Content-Type': 'multipart/form-data',
      },
    });
  },
};
