/**
 * Supplement Shop Config Application Service
 *
 * 补剂商城的可配置项（单例）：加价倍率、分装服务费、包材费、圆整规则、
 * 运费策略、分装有效期系数、售后策略。
 *
 * 刻意与鲜食的 GlobalConfig 解耦，详见 docs/_archive/plans/2026-09-18-supplement-shop-design.md
 */

import { BadRequestException, Injectable } from '@nestjs/common';
import { PrismaService } from '../../infrastructure/prisma.service';
import {
  SUPPLEMENT_SHOP_CONFIG_DEFAULTS,
  diffSupplementLaunchTargets,
} from './supplement-shop-config.constants';

export const SUPPLEMENT_SHOP_CONFIG_ID = 'singleton';

/** 标签上默认显示的品牌名 */
export const DEFAULT_LABEL_BRAND_NAME = 'Setar赛文的食堂';

export type SupplementServiceFeeMode = 'PER_ORDER' | 'PER_BAG';
export type SupplementPriceRoundingMode =
  | 'NONE'
  | 'CEIL_TO_0_1'
  | 'CEIL_TO_0_5'
  | 'CEIL_TO_1';
export type SupplementShippingMode = 'FLAT_RATE' | 'TEMPLATE';

export interface SupplementShopConfigDto {
  enabled: boolean;
  /** 补剂等价组候选总开关；审核完再打开（2026-10-26） */
  equivalenceEnabled?: boolean;
  markupMultiplier: number;
  serviceFeeMode: SupplementServiceFeeMode;
  serviceFeeAmount: number;
  packagingFeePerBag: number;
  priceRoundingMode: SupplementPriceRoundingMode;
  minOrderAmount: number;
  roundUpUsage: boolean;
  /** 加量：用户一次最多买几份 */
  maxPortionMultiplier: number;
  /**
   * @deprecated 2026-11-01 起补剂不再有"天数"，这份配置不再参与任何计算。
   * 字段保留只为兼容后台配置页与历史数据；不要再用它做份数/效期判断。
   */
  maxTotalDays: number;
  /** 单笔分装袋数超过这个值，下单页提示"发货会顺延"（只提示，不拦单） */
  bulkBagThreshold: number;
  /** 补剂订单支付超时（分钟）；0 = 不自动关单。与鲜食订单独立 */
  paymentTimeoutMinutes: number;
  /** 截单时间 HH:mm（Asia/Shanghai） */
  dailyCutoffTime: string;
  /** 每日分装订单数上限（补发单也计入） */
  dailyPackingCapacity: number;
  /** 自动排期开关 */
  autoScheduleEnabled: boolean;
  /** 售后窗口（发货后天数） */
  aftersaleWindowDays: number;
  /** 发货后自动完成天数 */
  autoCompleteDays: number;
  /** 商品满多少免服务费；null/0 = 不启用 */
  freeServiceThreshold: number | null;
  shippingMode: SupplementShippingMode;
  flatShippingFee: number;
  shippingTemplateId: string | null;
  freeShippingThreshold: number | null;
  powderShelfLifeMonths: number;
  solidShelfLifeMonths: number;
  oilShelfLifeMonths: number;
  minRemainingShelfLifeDays: number;
  aftersalePolicy: string | null;
  wechatTemplateScheduled: string | null;
  wechatTemplateShipped: string | null;
  wechatTemplateDelay: string | null;
  wechatTemplateAftersale: string | null;
  labelBrandName: string;
  labelIncludeDesiccantNotice: boolean;
  updatedAt: string | null;
}

export type UpdateSupplementShopConfigDto = Partial<
  Omit<SupplementShopConfigDto, 'updatedAt'>
>;

const SERVICE_FEE_MODES: SupplementServiceFeeMode[] = ['PER_ORDER', 'PER_BAG'];
const ROUNDING_MODES: SupplementPriceRoundingMode[] = [
  'NONE',
  'CEIL_TO_0_1',
  'CEIL_TO_0_5',
  'CEIL_TO_1',
];
const SHIPPING_MODES: SupplementShippingMode[] = ['FLAT_RATE', 'TEMPLATE'];

@Injectable()
export class SupplementShopConfigService {
  constructor(private readonly prisma: PrismaService) {}

  /** 读取配置；首次访问自动建单例并落默认值 */
  async getConfig(): Promise<SupplementShopConfigDto> {
    const existing = await this.prisma.supplementShopConfig.findUnique({
      where: { id: SUPPLEMENT_SHOP_CONFIG_ID },
    });

    if (existing) {
      return this.toDto(existing);
    }

    const created = await this.prisma.supplementShopConfig.create({
      data: {
        id: SUPPLEMENT_SHOP_CONFIG_ID,
        ...SUPPLEMENT_SHOP_CONFIG_DEFAULTS,
      },
    });
    return this.toDto(created);
  }

  async updateConfig(
    dto: UpdateSupplementShopConfigDto,
  ): Promise<SupplementShopConfigDto> {
    this.assertValid(dto);

    if (dto.shippingMode === 'TEMPLATE' && dto.shippingTemplateId) {
      const template = await this.prisma.shippingTemplate.findUnique({
        where: { id: dto.shippingTemplateId },
        select: { id: true, isActive: true },
      });
      if (!template) {
        throw new BadRequestException(
          `运费模板不存在: ${dto.shippingTemplateId}`,
        );
      }
      if (!template.isActive) {
        throw new BadRequestException('所选运费模板已停用，请先启用或换一个');
      }
    }

    // 确保单例存在（Prisma upsert 一次搞定）
    const updated = await this.prisma.supplementShopConfig.upsert({
      where: { id: SUPPLEMENT_SHOP_CONFIG_ID },
      create: { id: SUPPLEMENT_SHOP_CONFIG_ID, ...this.toWriteData(dto) },
      update: this.toWriteData(dto),
    });

    return this.toDto(updated);
  }

  async getConfigHealth(): Promise<{
    isAligned: boolean;
    diffs: ReturnType<typeof diffSupplementLaunchTargets>;
  }> {
    const config = await this.getConfig();
    const diffs = diffSupplementLaunchTargets(
      config as unknown as Record<string, unknown>,
    );
    return { isAligned: diffs.length === 0, diffs };
  }

  async isEnabled(): Promise<boolean> {
    const config = await this.getConfig();
    return config.enabled;
  }

  private assertValid(dto: UpdateSupplementShopConfigDto): void {
    if (dto.serviceFeeMode && !SERVICE_FEE_MODES.includes(dto.serviceFeeMode)) {
      throw new BadRequestException(
        `不支持的分装服务费计费方式: ${dto.serviceFeeMode}`,
      );
    }
    if (
      dto.priceRoundingMode &&
      !ROUNDING_MODES.includes(dto.priceRoundingMode)
    ) {
      throw new BadRequestException(
        `不支持的圆整规则: ${dto.priceRoundingMode}`,
      );
    }
    if (dto.shippingMode && !SHIPPING_MODES.includes(dto.shippingMode)) {
      throw new BadRequestException(`不支持的运费策略: ${dto.shippingMode}`);
    }
    if (dto.shippingMode === 'TEMPLATE' && !dto.shippingTemplateId) {
      throw new BadRequestException('按重量计费时必须选择一个运费模板');
    }

    if (dto.markupMultiplier !== undefined) {
      if (
        !Number.isFinite(dto.markupMultiplier) ||
        dto.markupMultiplier <= 0 ||
        dto.markupMultiplier > 20
      ) {
        throw new BadRequestException('加价倍率必须在 0（不含）到 20 之间');
      }
    }

    for (const [key, label] of [
      ['serviceFeeAmount', '分装服务费'],
      ['packagingFeePerBag', '包材费'],
      ['minOrderAmount', '最低起送金额'],
      ['flatShippingFee', '一口价运费'],
    ] as const) {
      const value = dto[key];
      if (value !== undefined && (!Number.isFinite(value) || value < 0)) {
        throw new BadRequestException(`${label}不能为负数`);
      }
    }

    if (dto.freeShippingThreshold !== undefined && dto.freeShippingThreshold !== null) {
      if (!Number.isFinite(dto.freeShippingThreshold) || dto.freeShippingThreshold < 0) {
        throw new BadRequestException('包邮门槛不能为负数');
      }
    }

    for (const [key, label] of [
      ['powderShelfLifeMonths', '粉剂分装有效期'],
      ['solidShelfLifeMonths', '片剂/胶囊分装有效期'],
      ['oilShelfLifeMonths', '油性软胶囊分装有效期'],
    ] as const) {
      const value = dto[key];
      if (value === undefined) continue;
      if (!Number.isInteger(value) || value <= 0 || value > 60) {
        throw new BadRequestException(`${label}必须是 1~60 的整数（月）`);
      }
    }

    for (const [key, label] of [
      ['wechatTemplateScheduled', '排期模板 ID'],
      ['wechatTemplateShipped', '发货模板 ID'],
      ['wechatTemplateDelay', '延迟模板 ID'],
      ['wechatTemplateAftersale', '售后模板 ID'],
    ] as const) {
      const value = dto[key];
      if (value !== undefined && value !== null && String(value).trim().length > 100) {
        throw new BadRequestException(`${label}不能超过 100 个字符`);
      }
    }

    if (dto.labelBrandName !== undefined && dto.labelBrandName.length > 100) {
      throw new BadRequestException('标签品牌名不能超过 100 个字');
    }

    if (dto.dailyCutoffTime !== undefined) {
      if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(dto.dailyCutoffTime.trim())) {
        throw new BadRequestException('截单时间必须是 HH:mm（00:00–23:59）');
      }
    }

    if (dto.dailyPackingCapacity !== undefined) {
      const value = dto.dailyPackingCapacity;
      if (!Number.isInteger(value) || value < 1 || value > 500) {
        throw new BadRequestException('每日分装订单上限必须是 1~500 的整数');
      }
    }

    if (dto.aftersaleWindowDays !== undefined) {
      const value = dto.aftersaleWindowDays;
      if (!Number.isInteger(value) || value < 0 || value > 365) {
        throw new BadRequestException('售后窗口必须是 0~365 的整数（天）');
      }
    }

    if (dto.autoCompleteDays !== undefined) {
      const value = dto.autoCompleteDays;
      if (!Number.isInteger(value) || value < 0 || value > 365) {
        throw new BadRequestException('自动完成天数必须是 0~365 的整数（天）');
      }
    }

    if (dto.freeServiceThreshold !== undefined && dto.freeServiceThreshold !== null) {
      if (!Number.isFinite(dto.freeServiceThreshold) || dto.freeServiceThreshold < 0) {
        throw new BadRequestException('免服务费门槛不能为负数');
      }
    }

    if (dto.minRemainingShelfLifeDays !== undefined) {
      const value = dto.minRemainingShelfLifeDays;
      if (!Number.isInteger(value) || value < 0 || value > 3650) {
        throw new BadRequestException(
          '最短可售剩余保质期必须是 0~3650 的整数（天）',
        );
      }
    }

    // ---- 加量 ----
    if (dto.maxPortionMultiplier !== undefined) {
      const value = dto.maxPortionMultiplier;
      // 上限 12 是防呆：真设成 100，用户界面会变成一堆选项，排产也没法预期
      if (!Number.isInteger(value) || value < 1 || value > 12) {
        throw new BadRequestException('加量份数上限必须是 1~12 的整数');
      }
    }

    if (dto.maxTotalDays !== undefined) {
      const value = dto.maxTotalDays;
      if (!Number.isInteger(value) || value < 1 || value > 365) {
        throw new BadRequestException('加量总天数上限必须是 1~365 的整数（天）');
      }
    }

    if (dto.bulkBagThreshold !== undefined) {
      const value = dto.bulkBagThreshold;
      if (!Number.isInteger(value) || value < 1 || value > 500) {
        throw new BadRequestException('大单提示袋数必须是 1~500 的整数');
      }
    }

    // ---- 支付超时 ----
    if (dto.paymentTimeoutMinutes !== undefined) {
      const value = dto.paymentTimeoutMinutes;
      // 上限 24 小时：再长就不叫"超时"了，只会让订单一直挂着
      if (!Number.isInteger(value) || value < 0 || value > 1440) {
        throw new BadRequestException(
          '补剂订单支付超时必须是 0~1440 的整数（分钟）；0 表示不自动关单',
        );
      }
    }
  }

  private toWriteData(dto: UpdateSupplementShopConfigDto) {
    return {
      ...(dto.enabled !== undefined && { enabled: dto.enabled }),
      ...(dto.equivalenceEnabled !== undefined && {
        equivalenceEnabled: dto.equivalenceEnabled,
      }),
      ...(dto.markupMultiplier !== undefined && {
        markupMultiplier: dto.markupMultiplier,
      }),
      ...(dto.serviceFeeMode !== undefined && {
        serviceFeeMode: dto.serviceFeeMode,
      }),
      ...(dto.serviceFeeAmount !== undefined && {
        serviceFeeAmount: dto.serviceFeeAmount,
      }),
      ...(dto.packagingFeePerBag !== undefined && {
        packagingFeePerBag: dto.packagingFeePerBag,
      }),
      ...(dto.priceRoundingMode !== undefined && {
        priceRoundingMode: dto.priceRoundingMode,
      }),
      ...(dto.minOrderAmount !== undefined && {
        minOrderAmount: dto.minOrderAmount,
      }),
      ...(dto.roundUpUsage !== undefined && { roundUpUsage: dto.roundUpUsage }),
      ...(dto.maxPortionMultiplier !== undefined && {
        maxPortionMultiplier: dto.maxPortionMultiplier,
      }),
      ...(dto.maxTotalDays !== undefined && {
        maxTotalDays: dto.maxTotalDays,
      }),
      ...(dto.bulkBagThreshold !== undefined && {
        bulkBagThreshold: dto.bulkBagThreshold,
      }),
      ...(dto.paymentTimeoutMinutes !== undefined && {
        paymentTimeoutMinutes: dto.paymentTimeoutMinutes,
      }),
      ...(dto.dailyCutoffTime !== undefined && {
        dailyCutoffTime: dto.dailyCutoffTime.trim(),
      }),
      ...(dto.dailyPackingCapacity !== undefined && {
        dailyPackingCapacity: dto.dailyPackingCapacity,
      }),
      ...(dto.autoScheduleEnabled !== undefined && {
        autoScheduleEnabled: dto.autoScheduleEnabled,
      }),
      ...(dto.aftersaleWindowDays !== undefined && {
        aftersaleWindowDays: dto.aftersaleWindowDays,
      }),
      ...(dto.autoCompleteDays !== undefined && {
        autoCompleteDays: dto.autoCompleteDays,
      }),
      ...(dto.freeServiceThreshold !== undefined && {
        freeServiceThreshold: dto.freeServiceThreshold,
      }),
      ...(dto.shippingMode !== undefined && { shippingMode: dto.shippingMode }),
      ...(dto.flatShippingFee !== undefined && {
        flatShippingFee: dto.flatShippingFee,
      }),
      ...(dto.shippingTemplateId !== undefined && {
        shippingTemplateId: dto.shippingTemplateId,
      }),
      ...(dto.freeShippingThreshold !== undefined && {
        freeShippingThreshold: dto.freeShippingThreshold,
      }),
      ...(dto.powderShelfLifeMonths !== undefined && {
        powderShelfLifeMonths: dto.powderShelfLifeMonths,
      }),
      ...(dto.solidShelfLifeMonths !== undefined && {
        solidShelfLifeMonths: dto.solidShelfLifeMonths,
      }),
      ...(dto.oilShelfLifeMonths !== undefined && {
        oilShelfLifeMonths: dto.oilShelfLifeMonths,
      }),
      ...(dto.minRemainingShelfLifeDays !== undefined && {
        minRemainingShelfLifeDays: dto.minRemainingShelfLifeDays,
      }),
      ...(dto.aftersalePolicy !== undefined && {
        aftersalePolicy: dto.aftersalePolicy?.trim() || null,
      }),
      ...(dto.wechatTemplateScheduled !== undefined && {
        wechatTemplateScheduled: dto.wechatTemplateScheduled?.trim() || null,
      }),
      ...(dto.wechatTemplateShipped !== undefined && {
        wechatTemplateShipped: dto.wechatTemplateShipped?.trim() || null,
      }),
      ...(dto.wechatTemplateDelay !== undefined && {
        wechatTemplateDelay: dto.wechatTemplateDelay?.trim() || null,
      }),
      ...(dto.wechatTemplateAftersale !== undefined && {
        wechatTemplateAftersale: dto.wechatTemplateAftersale?.trim() || null,
      }),
      ...(dto.labelBrandName !== undefined && {
        labelBrandName: dto.labelBrandName.trim() || DEFAULT_LABEL_BRAND_NAME,
      }),
      ...(dto.labelIncludeDesiccantNotice !== undefined && {
        labelIncludeDesiccantNotice: dto.labelIncludeDesiccantNotice,
      }),
    };
  }

  private toDto(row: {
    enabled: boolean;
    equivalenceEnabled?: boolean;
    markupMultiplier: unknown;
    serviceFeeMode: string;
    serviceFeeAmount: unknown;
    packagingFeePerBag: unknown;
    priceRoundingMode: string;
    minOrderAmount: unknown;
    roundUpUsage: boolean;
    maxPortionMultiplier: number;
    maxTotalDays: number;
    bulkBagThreshold: number;
    paymentTimeoutMinutes: number;
    dailyCutoffTime: string;
    dailyPackingCapacity: number;
    autoScheduleEnabled: boolean;
    aftersaleWindowDays: number;
    autoCompleteDays: number;
    freeServiceThreshold: unknown;
    shippingMode: string;
    flatShippingFee: unknown;
    shippingTemplateId: string | null;
    freeShippingThreshold: unknown;
    powderShelfLifeMonths: number;
    solidShelfLifeMonths: number;
    oilShelfLifeMonths: number;
    minRemainingShelfLifeDays: number;
    aftersalePolicy: string | null;
    wechatTemplateScheduled: string | null;
    wechatTemplateShipped: string | null;
    wechatTemplateDelay: string | null;
    wechatTemplateAftersale: string | null;
    labelBrandName: string;
    labelIncludeDesiccantNotice: boolean;
    updatedAt: Date;
  }): SupplementShopConfigDto {
    return {
      enabled: row.enabled,
      equivalenceEnabled: row.equivalenceEnabled === true,
      markupMultiplier: Number(row.markupMultiplier),
      serviceFeeMode: row.serviceFeeMode as SupplementServiceFeeMode,
      serviceFeeAmount: Number(row.serviceFeeAmount),
      packagingFeePerBag: Number(row.packagingFeePerBag),
      priceRoundingMode: row.priceRoundingMode as SupplementPriceRoundingMode,
      minOrderAmount: Number(row.minOrderAmount),
      roundUpUsage: row.roundUpUsage,
      maxPortionMultiplier: Number(row.maxPortionMultiplier),
      maxTotalDays: Number(row.maxTotalDays),
      bulkBagThreshold: Number(row.bulkBagThreshold),
      paymentTimeoutMinutes: Number(row.paymentTimeoutMinutes),
      dailyCutoffTime: row.dailyCutoffTime,
      dailyPackingCapacity: Number(row.dailyPackingCapacity),
      autoScheduleEnabled: row.autoScheduleEnabled,
      aftersaleWindowDays: Number(row.aftersaleWindowDays),
      autoCompleteDays: Number(row.autoCompleteDays),
      freeServiceThreshold:
        row.freeServiceThreshold === null ||
        row.freeServiceThreshold === undefined
          ? null
          : Number(row.freeServiceThreshold),
      shippingMode: row.shippingMode as SupplementShippingMode,
      flatShippingFee: Number(row.flatShippingFee),
      shippingTemplateId: row.shippingTemplateId,
      freeShippingThreshold:
        row.freeShippingThreshold === null ||
        row.freeShippingThreshold === undefined
          ? null
          : Number(row.freeShippingThreshold),
      powderShelfLifeMonths: row.powderShelfLifeMonths,
      solidShelfLifeMonths: row.solidShelfLifeMonths,
      oilShelfLifeMonths: row.oilShelfLifeMonths,
      minRemainingShelfLifeDays: row.minRemainingShelfLifeDays,
      aftersalePolicy: row.aftersalePolicy,
      wechatTemplateScheduled: row.wechatTemplateScheduled,
      wechatTemplateShipped: row.wechatTemplateShipped,
      wechatTemplateDelay: row.wechatTemplateDelay,
      wechatTemplateAftersale: row.wechatTemplateAftersale,
      labelBrandName: row.labelBrandName || DEFAULT_LABEL_BRAND_NAME,
      labelIncludeDesiccantNotice: row.labelIncludeDesiccantNotice,
      updatedAt: row.updatedAt ? row.updatedAt.toISOString() : null,
    };
  }
}
