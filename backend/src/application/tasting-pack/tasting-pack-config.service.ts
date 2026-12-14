/**
 * 试吃装设置（单例）
 *
 * 仅在 Web 管理后台「定价设置 → 试吃装」维护，与全局鲜食采用同一套「目标利润率」算价概念：
 *   商品售价 = ceil(单套总成本 ÷ (1 − targetMargin))
 * 运费按重量模板另计，不参与目标利润率计算。
 *
 * 沿用 supplement_shop_config 的单例模式：id 固定为 'singleton'。
 */

import { BadRequestException, Injectable } from '@nestjs/common';
import { PrismaService } from '../../infrastructure/prisma.service';
import { PriceRoundingMode } from '../../domain/pricing/price-rounding';

export const TASTING_PACK_CONFIG_ID = 'singleton';
export const TASTING_PACK_MAX_SETS_PER_ORDER = 10;
export const TASTING_PACK_BAGS_PER_RECIPE = 1;
export const TASTING_PACK_SPEC_G = 100;

const ROUNDING_MODES: string[] = [
  PriceRoundingMode.NONE,
  PriceRoundingMode.CEIL_TO_0_1,
  PriceRoundingMode.CEIL_TO_0_5,
  PriceRoundingMode.CEIL_TO_1,
];

const CUTOFF_TIME_REGEX = /^([01]\d|2[0-3]):([0-5]\d)$/;

export interface TastingPackConfigDto {
  enabled: boolean;
  /** 试吃装目标利润率（毛利占最终商品售价的比例，不含运费），范围 [0, 0.70] */
  targetMargin: number;
  priceRoundingMode: PriceRoundingMode;
  /** 当日发货截单时间（上海时区 HH:mm），默认 18:00 */
  dailyCutoffTime: string;
  /** 缺货自动排产制作袋数（每道食谱 100g 试吃袋），默认 40 */
  autoProduceBags: number;
  /** 成品保质期（月），默认 6 */
  shelfLifeMonths: number;
  updatedAt: string | null;
}

export type UpdateTastingPackConfigDto = Partial<
  Omit<TastingPackConfigDto, 'updatedAt'>
>;

const INTEGER_BOUNDS: Array<{
  key: 'autoProduceBags' | 'shelfLifeMonths';
  label: string;
  min: number;
  max: number;
}> = [
  { key: 'autoProduceBags', label: '缺货自动制作袋数', min: 1, max: 500 },
  { key: 'shelfLifeMonths', label: '成品保质期', min: 1, max: 24 },
];

@Injectable()
export class TastingPackConfigService {
  constructor(private readonly prisma: PrismaService) {}

  /** 读取配置；单例不存在时自动落默认值 */
  async getConfig(): Promise<TastingPackConfigDto> {
    const existing = await this.prisma.tastingPackConfig.findUnique({
      where: { id: TASTING_PACK_CONFIG_ID },
    });

    if (existing) {
      return this.toDto(existing);
    }

    const created = await this.prisma.tastingPackConfig.create({
      data: { id: TASTING_PACK_CONFIG_ID },
    });
    return this.toDto(created);
  }

  async updateConfig(
    dto: UpdateTastingPackConfigDto,
  ): Promise<TastingPackConfigDto> {
    this.assertValid(dto);

    const updated = await this.prisma.tastingPackConfig.upsert({
      where: { id: TASTING_PACK_CONFIG_ID },
      create: { id: TASTING_PACK_CONFIG_ID, ...this.toWriteData(dto) },
      update: this.toWriteData(dto),
    });

    return this.toDto(updated);
  }

  async isEnabled(): Promise<boolean> {
    const config = await this.getConfig();
    return config.enabled;
  }

  private assertValid(dto: UpdateTastingPackConfigDto): void {
    if (dto.targetMargin !== undefined) {
      const value = dto.targetMargin;
      if (!Number.isFinite(value) || value < 0 || value > 0.7) {
        throw new BadRequestException('试吃装目标利润率必须在 0% 到 70% 之间');
      }
    }

    if (
      dto.priceRoundingMode !== undefined &&
      !ROUNDING_MODES.includes(dto.priceRoundingMode)
    ) {
      throw new BadRequestException(
        `不支持的圆整规则: ${dto.priceRoundingMode}`,
      );
    }

    if (dto.dailyCutoffTime !== undefined) {
      if (
        typeof dto.dailyCutoffTime !== 'string' ||
        !CUTOFF_TIME_REGEX.test(dto.dailyCutoffTime)
      ) {
        throw new BadRequestException(
          '当日发货截单时间格式必须为 HH:mm（例如 18:00）',
        );
      }
    }

    for (const { key, label, min, max } of INTEGER_BOUNDS) {
      const value = dto[key];
      if (value === undefined) continue;
      if (!Number.isInteger(value) || value < min || value > max) {
        throw new BadRequestException(
          `${label}必须是 ${min}~${max} 的整数`,
        );
      }
    }
  }

  private toWriteData(dto: UpdateTastingPackConfigDto) {
    return {
      ...(dto.enabled !== undefined && { enabled: dto.enabled }),
      ...(dto.targetMargin !== undefined && { targetMargin: dto.targetMargin }),
      ...(dto.priceRoundingMode !== undefined && {
        priceRoundingMode: dto.priceRoundingMode,
      }),
      ...(dto.dailyCutoffTime !== undefined && {
        dailyCutoffTime: dto.dailyCutoffTime,
      }),
      ...(dto.autoProduceBags !== undefined && {
        autoProduceBags: dto.autoProduceBags,
      }),
      ...(dto.shelfLifeMonths !== undefined && {
        shelfLifeMonths: dto.shelfLifeMonths,
      }),
    };
  }

  private toDto(row: {
    enabled: boolean;
    targetMargin: unknown;
    priceRoundingMode: string;
    dailyCutoffTime: string;
    autoProduceBags: number;
    shelfLifeMonths: number;
    updatedAt: Date;
  }): TastingPackConfigDto {
    return {
      enabled: row.enabled,
      targetMargin: Number(row.targetMargin),
      priceRoundingMode: row.priceRoundingMode as PriceRoundingMode,
      dailyCutoffTime: row.dailyCutoffTime,
      autoProduceBags: row.autoProduceBags,
      shelfLifeMonths: row.shelfLifeMonths,
      updatedAt: row.updatedAt ? row.updatedAt.toISOString() : null,
    };
  }
}
