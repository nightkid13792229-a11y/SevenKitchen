/**
 * Global Config DTOs
 * Data transfer objects for global configuration management
 */

import {
  IsBoolean,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export class UpdateGlobalConfigDto {
  @IsOptional()
  @IsNumber()
  @Min(0)
  laborHourlyRate?: number;

  @IsOptional()
  @IsNumber()
  @Min(100)
  minOrderWeightG?: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  defaultBatchCapacityG?: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(1)
  targetMargin?: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  overheadCostPerKg?: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(1)
  targetBatchUtilization?: number;

  @IsOptional()
  @IsNumber()
  @Min(1)
  supplementLossRate?: number;

  /**
   * 内部生产损耗系数（1–2 的系数，1.07 = 损耗 7%）。
   *
   * 只用于**新建**定制食谱时写进 `Recipe.productionLossRate`；
   * 已有食谱与交付快照保持原值，不会被这个值回溯改写。
   */
  @IsOptional()
  @IsNumber()
  @Min(1)
  @Max(2)
  productionLossRate?: number;

  @IsOptional()
  @IsBoolean()
  autoDeductInventoryOnProduction?: boolean;

  @IsOptional()
  @IsBoolean()
  packagingDeductionEnabled?: boolean;

  @IsOptional()
  packagingDeductionConfig?: any;

  @IsOptional()
  @IsBoolean()
  dailyNetOrderingEnabled?: boolean;

  @IsOptional()
  @IsBoolean()
  inventoryNetShadowEnabled?: boolean;

  @IsOptional()
  @IsString()
  defaultProductLabelId?: string | null;

  @IsOptional()
  @IsString()
  defaultIcePackId?: string | null;

  @IsOptional()
  @IsString()
  defaultShippingTemplateId?: string | null;

  @IsOptional()
  @IsString()
  packageExampleImageUrl?: string | null;

  @IsOptional()
  @IsString()
  shippingCompanyLogoUrl?: string | null;

  @IsOptional()
  @IsString()
  homeHeaderBgImageUrl?: string | null;

  @IsOptional()
  @IsString()
  diySheetHeaderBgImageUrl?: string | null;

  @IsOptional()
  @IsNumber()
  @Min(5)
  @Max(180)
  paymentTimeoutMinutes?: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(1)
  ingredientPriceAutoApproveThreshold?: number;

  @IsOptional()
  equipmentRecommendations?: any;

  /**
   * 疫苗板块应急开关（2026-10-16 B4）。
   *
   * 关掉它的命令（admin-web 的「全局配置」页也在改同一张表）：
   *   curl -X PUT .../api/v1/admin/global-config \
   *     -d '{"vaccineFeatureEnabled": false, "vaccineFeatureNotice": "疫苗功能维护中，稍后开放"}'
   */
  @IsOptional()
  @IsBoolean()
  vaccineFeatureEnabled?: boolean;

  /** 关掉疫苗板块时给顾客看的一句话（可空） */
  @IsOptional()
  @IsString()
  @MaxLength(200)
  vaccineFeatureNotice?: string | null;

  /** 疫苗到期微信订阅消息模板编号（可空；空时回退环境变量或鲜食排期模板） */
  @IsOptional()
  @IsString()
  @MaxLength(120)
  wechatTemplateVaccineReminder?: string | null;

  /** 复诊提醒微信订阅消息模板编号（可空） */
  @IsOptional()
  @IsString()
  @MaxLength(120)
  wechatTemplateFollowUpReminder?: string | null;

  /** 体重称重提醒微信订阅消息模板编号（可空） */
  @IsOptional()
  @IsString()
  @MaxLength(120)
  wechatTemplateWeightReminder?: string | null;

  /** 识别每日上限（B5）；0 = 不限量 */
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(100000)
  healthExtractionDailyLimit?: number;

  /** 15天装标准备餐周期折扣率（0.50–1.00，默认 0.98） */
  @IsOptional()
  @IsNumber()
  @Min(0.5)
  @Max(1)
  cycle15DiscountRate?: number;

  /** 30天装标准备餐周期折扣率（0.50–1.00，默认 0.95） */
  @IsOptional()
  @IsNumber()
  @Min(0.5)
  @Max(1)
  cycle30DiscountRate?: number;
}

export class UpdateLabelPrinterSlotDto {
  /** 蓝牙广播名称（如 B3S-Hxxxxxxxxx）；传 null 或空串表示解绑；不传则仅改名称 */
  @IsOptional()
  @IsString()
  @MaxLength(80)
  bluetoothName?: string | null;

  /** 自定义中文备注名（如“生产区-鲜食大标签”） */
  @IsOptional()
  @IsString()
  @MaxLength(30)
  alias?: string | null;

  /** 可选设备 ID（仅作参考记录） */
  @IsOptional()
  @IsString()
  @MaxLength(120)
  deviceId?: string | null;
}

export class UpdateLabelPrinterAliasDto {
  /** 打印机蓝牙广播名称（如 B3S_P-H205012021） */
  @IsString()
  @MaxLength(80)
  bluetoothName!: string;

  /** 自定义中文备注名（如“生产区-鲜食大标签”） */
  @IsString()
  @MaxLength(30)
  alias!: string;
}
