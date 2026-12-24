import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../infrastructure/prisma.service';
import { InventoryService } from '../inventory/inventory.service';
import { GlobalConfigService } from '../config/global-config.service';
import {
  extractBoxNumber,
  normalizePackagingDeductionConfig,
  selectSupplementPouchTierKey,
  type PackagingDeductionConfig,
  type SupplementPouchTierKey,
} from '../config/packaging-deduction-config';
import { ICE_PACK_INGREDIENT_ID } from '../../domain/packaging/packaging.service';
import { perBaseUnitCost } from '../../domain/ingredient/unit-price';
import { TimezoneUtil } from '../../utils/timezone.util';

export type PackagingRoleCode =
  | 'POUCH'
  | 'DESICCANT'
  | 'LABEL'
  | 'ZIP_BAG'
  | 'BOX'
  | 'ICE_PACK';

export interface SupplementPackagingCostLineInput {
  name?: string;
  unit: string;
  physicalForm: string | null;
  packedAmount: number;
  bags: number;
}

export interface SupplementPackagingCostItem {
  role: PackagingRoleCode;
  ingredientId: string;
  name: string;
  spec: string | null;
  quantity: number;
  unitCost: number;
  cost: number;
}

export interface SupplementPackagingCostEstimate {
  /** 内部包材总成本（元，四舍五入至 2 位小数） */
  totalCost: number;
  /** 内包装成本小计（铝箔袋 + 标签 + 补剂自封袋 + 干燥剂） */
  innerCost: number;
  /** 外包装成本小计（6 号泡沫箱 + 冰袋；无需发货/自用为 0） */
  outerCost: number;
  shippingType: 'NORMAL' | 'NOT_REQUIRED';
  boxCount: number;
  items: SupplementPackagingCostItem[];
}

export interface PackagingRuleDto {
  id: string;
  role: 'POUCH' | 'DESICCANT' | 'LABEL';
  ingredientId: string;
  ingredientName: string;
  /** 包材规格/型号，用于区分同名不同尺寸的袋/标签 */
  ingredientSpec: string | null;
  ingredientBrand: string | null;
  physicalForm: string | null;
  unitPattern: string | null;
  minAmount: number | null;
  maxAmount: number | null;
  priority: number;
  enabled: boolean;
  note: string | null;
}

export interface UpsertPackagingRuleInput {
  id?: string;
  role: 'POUCH' | 'DESICCANT' | 'LABEL';
  ingredientId: string;
  physicalForm?: string | null;
  unitPattern?: string | null;
  minAmount?: number | null;
  maxAmount?: number | null;
  priority?: number;
  enabled?: boolean;
  note?: string | null;
}

/**
 * 补剂包材规则 + 分装汇总 + 发货自动扣减（2026-12-21 重定口径）
 *
 * 扣减节点统一在「确认发货」：
 * - 铝箔分装袋（6×8 / 8×11 / 10×15cm）：按每项形态与单袋装量匹配，每项扣 bags 个
 * - 40×60mm 标签：每个铝箔分装袋 1 张 + 每套自封袋封面 1 张（bagCount + portionMultiplier）
 * - 10×20cm 补剂分装自封袋：每份 1 个（按订单 portionMultiplier）
 * - 干燥剂：每个补剂自封袋 1 包（按订单 portionMultiplier）
 * - 外包装（仅正常快递发货扣，自用/无需发货不扣）：6 号泡沫箱 × 箱数(默认1) + 冰袋 × 2/箱（不套保温袋）
 */
@Injectable()
export class SupplementPackagingService {
  private readonly logger = new Logger(SupplementPackagingService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly inventoryService: InventoryService,
    private readonly globalConfigService: GlobalConfigService,
  ) {}

  async listRules(): Promise<PackagingRuleDto[]> {
    const rows = await this.prisma.supplementPackagingRule.findMany({
      include: {
        ingredient: { select: { name: true, brand: true, productModel: true } },
      },
      orderBy: [{ role: 'asc' }, { priority: 'desc' }, { createdAt: 'asc' }],
    });
    return rows.map((row) => this.toDto(row));
  }

  async listPackagingIngredients() {
    return this.prisma.ingredient.findMany({
      where: { type: 'PACKAGING' },
      select: {
        id: true,
        name: true,
        brand: true,
        productModel: true,
        baseUnit: true,
        unitDisplayLabel: true,
        purchaseUnit: true,
      },
      orderBy: { name: 'asc' },
    });
  }

  async upsertRule(input: UpsertPackagingRuleInput): Promise<PackagingRuleDto> {
    if (!['POUCH', 'DESICCANT', 'LABEL'].includes(input.role)) {
      throw new BadRequestException('包材角色不合法');
    }
    const ingredient = await this.prisma.ingredient.findUnique({
      where: { id: input.ingredientId },
      select: { id: true, type: true },
    });
    if (!ingredient || ingredient.type !== 'PACKAGING') {
      throw new BadRequestException('包材必须来自 PACKAGING 类型的原料档案');
    }
    if (
      input.minAmount !== undefined &&
      input.minAmount !== null &&
      input.minAmount < 0
    ) {
      throw new BadRequestException('最小量不能为负数');
    }
    if (
      input.maxAmount !== undefined &&
      input.maxAmount !== null &&
      input.minAmount !== undefined &&
      input.minAmount !== null &&
      input.maxAmount < input.minAmount
    ) {
      throw new BadRequestException('最大量不能小于最小量');
    }

    const data: any = {
      role: input.role,
      ingredientId: input.ingredientId,
      physicalForm: input.physicalForm ?? null,
      unitPattern: input.unitPattern?.trim() || null,
      minAmount: input.minAmount ?? null,
      maxAmount: input.maxAmount ?? null,
      priority: input.priority ?? 0,
      enabled: input.enabled ?? true,
      note: input.note?.trim() || null,
    };

    const row = input.id
      ? await this.prisma.supplementPackagingRule.update({
          where: { id: input.id },
          data,
          include: {
            ingredient: {
              select: { name: true, brand: true, productModel: true },
            },
          },
        })
      : await this.prisma.supplementPackagingRule.create({
          data,
          include: {
            ingredient: {
              select: { name: true, brand: true, productModel: true },
            },
          },
        });
    return this.toDto(row as any);
  }

  async deleteRule(id: string): Promise<{ deleted: boolean }> {
    const existing = await this.prisma.supplementPackagingRule.findUnique({
      where: { id },
      select: { id: true },
    });
    if (!existing) throw new NotFoundException('包材规则不存在');
    await this.prisma.supplementPackagingRule.delete({ where: { id } });
    return { deleted: true };
  }

  private normText(item: { name?: string | null; productModel?: string | null }) {
    return `${item.name || ''} ${item.productModel || ''}`
      .toLowerCase()
      .replace(/[×xX＊]/g, '*');
  }

  private hasDim(text: string, a: number, b: number): boolean {
    const re = new RegExp(`(?:^|[^0-9])(${a}\\*${b}|${b}\\*${a})(?:[^0-9]|$)`);
    return re.test(text);
  }

  private resolveConfiguredPouchId(
    ruleConfig: PackagingDeductionConfig,
    tierKey: SupplementPouchTierKey | null,
  ): string | null {
    if (!tierKey) return null;
    if (tierKey === 'small6x8') {
      return ruleConfig.supplementPouchTiers.small6x8IngredientId;
    }
    if (tierKey === 'medium8x11') {
      return ruleConfig.supplementPouchTiers.medium8x11IngredientId;
    }
    return ruleConfig.supplementPouchTiers.large10x15IngredientId;
  }

  private findFallbackPouchByTier(
    packagingIngredients: Array<{
      id: string;
      name: string;
      productModel: string | null;
    }>,
    tierKey: SupplementPouchTierKey | null,
  ) {
    if (!tierKey) return null;
    const candidates = packagingIngredients.filter((item) => {
      const text = this.normText(item);
      if (text.includes('食品真空袋') || text.includes('保温袋')) return false;
      return text.includes('铝箔') || text.includes('分装袋');
    });
    const dims: Record<SupplementPouchTierKey, [number, number]> = {
      small6x8: [6, 8],
      medium8x11: [8, 11],
      large10x15: [10, 15],
    };
    const [a, b] = dims[tierKey];
    return (
      candidates.find((item) => this.hasDim(this.normText(item), a, b)) ?? null
    );
  }

  private findFallbackZipBag(
    packagingIngredients: Array<{
      id: string;
      name: string;
      productModel: string | null;
    }>,
  ) {
    return (
      packagingIngredients.find((item) => {
        const text = this.normText(item);
        return text.includes('自封袋') && this.hasDim(text, 10, 20);
      }) ??
      packagingIngredients.find((item) => {
        const text = this.normText(item);
        return text.includes('补剂') && text.includes('自封袋');
      }) ??
      null
    );
  }

  private findFallbackLabel(
    packagingIngredients: Array<{
      id: string;
      name: string;
      productModel: string | null;
    }>,
  ) {
    return (
      packagingIngredients.find((item) => {
        const text = this.normText(item);
        return text.includes('标签') && this.hasDim(text, 40, 60);
      }) ?? null
    );
  }

  private findFallbackDesiccant(
    packagingIngredients: Array<{
      id: string;
      name: string;
      productModel: string | null;
    }>,
  ) {
    return (
      packagingIngredients.find((item) => item.name.includes('干燥剂')) ?? null
    );
  }

  private findFallbackBox6(
    packagingIngredients: Array<{
      id: string;
      name: string;
      productModel: string | null;
    }>,
  ) {
    return (
      packagingIngredients.find(
        (item) =>
          item.name.includes('泡沫箱') && extractBoxNumber(item) === '6',
      ) ?? null
    );
  }

  async getPackingSummary(dateInput?: string) {
    const date = dateInput
      ? TimezoneUtil.parseDateOnly(dateInput)
      : TimezoneUtil.toShanghaiDateOnly(new Date());
    const [config, globalConfig, orders, rules, packagingIngredients] =
      await Promise.all([
        this.prisma.supplementShopConfig.findUnique({
          where: { id: 'singleton' },
          select: { dailyPackingCapacity: true },
        }),
        this.globalConfigService.getGlobalConfig(),
        this.prisma.supplementOrder.findMany({
          where: {
            packingDate: date,
            status: { in: ['PAID', 'PACKING', 'PACKED'] },
          },
          select: {
            id: true,
            orderNo: true,
            status: true,
            bagCount: true,
            portionMultiplier: true,
            shippingAddressSnapshot: true,
            items: {
              select: {
                ingredientId: true,
                name: true,
                unit: true,
                physicalForm: true,
                packedAmount: true,
                bags: true,
              },
            },
          },
          orderBy: { orderNo: 'asc' },
        }),
        this.prisma.supplementPackagingRule.findMany({
          where: { enabled: true },
          include: {
            ingredient: {
              select: { id: true, name: true, brand: true, productModel: true },
            },
          },
          orderBy: [{ priority: 'desc' }, { createdAt: 'asc' }],
        }),
        this.prisma.ingredient.findMany({
          where: { type: 'PACKAGING' },
          select: { id: true, name: true, productModel: true },
        }),
      ]);

    const ruleConfig = normalizePackagingDeductionConfig(
      (globalConfig as any).packagingDeductionConfig,
    );
    const ingredientById = new Map(
      packagingIngredients.map((item) => [item.id, item]),
    );

    const ingredientTotals = new Map<
      string,
      {
        ingredientId: string;
        name: string;
        unit: string;
        quantity: number;
        orders: Set<string>;
      }
    >();
    const packagingNeeds = new Map<
      string,
      {
        role: PackagingRoleCode;
        name: string;
        quantity: number;
        configured: boolean;
      }
    >();
    const missingRules: string[] = [];
    let bagCount = 0;
    let totalPortions = 0;

    const addNeed = (
      key: string,
      role: PackagingRoleCode,
      name: string,
      quantity: number,
      configured: boolean,
    ) => {
      if (quantity <= 0) return;
      const current = packagingNeeds.get(key);
      if (current) current.quantity += quantity;
      else packagingNeeds.set(key, { role, name, quantity, configured });
    };

    for (const order of orders) {
      const orderPortions = Math.max(1, Number(order.portionMultiplier) || 1);
      totalPortions += orderPortions;

      for (const item of order.items) {
        const itemBags = Math.max(1, Number(item.bags) || 1);
        bagCount += itemBags;
        const quantity = Number(item.packedAmount) * itemBags;
        const key = `${item.ingredientId}::${item.unit}`;
        const current = ingredientTotals.get(key);
        if (current) {
          current.quantity += quantity;
          current.orders.add(order.id);
        } else {
          ingredientTotals.set(key, {
            ingredientId: item.ingredientId,
            name: item.name,
            unit: item.unit,
            quantity,
            orders: new Set([order.id]),
          });
        }

        // 1. 优先命中带专属「单位匹配」（如 平勺）的自定义规则，确保特殊单位能精确覆盖默认 3 档
        const unitSpecificRules = rules.filter(
          (r) => r.role === 'POUCH' && Boolean(r.unitPattern && r.unitPattern.trim()),
        );
        const unitRule = this.resolveRule(
          unitSpecificRules,
          'POUCH',
          item.physicalForm,
          item.unit,
          Number(item.packedAmount),
        );
        if (unitRule) {
          addNeed(
            `POUCH:${unitRule.id}`,
            'POUCH',
            unitRule.ingredient.name,
            itemBags,
            true,
          );
          continue;
        }

        const tierKey = selectSupplementPouchTierKey(
          item.physicalForm,
          Number(item.packedAmount),
          item.unit,
        );
        const configuredPouchId = this.resolveConfiguredPouchId(
          ruleConfig,
          tierKey,
        );
        const configuredPouch = configuredPouchId
          ? ingredientById.get(configuredPouchId)
          : null;

        if (configuredPouch) {
          addNeed(
            `POUCH:${configuredPouch.id}`,
            'POUCH',
            configuredPouch.name,
            itemBags,
            true,
          );
          continue;
        }

        const rule = this.resolveRule(
          rules,
          'POUCH',
          item.physicalForm,
          item.unit,
          Number(item.packedAmount),
        );
        if (rule) {
          addNeed(
            `POUCH:${rule.id}`,
            'POUCH',
            rule.ingredient.name,
            itemBags,
            true,
          );
        } else {
          const fallback = this.findFallbackPouchByTier(
            packagingIngredients,
            tierKey,
          );
          if (fallback) {
            addNeed(
              `POUCH:${fallback.id}`,
              'POUCH',
              fallback.name,
              itemBags,
              true,
            );
          } else {
            missingRules.push(
              `${item.name}（${item.physicalForm ?? '未填形态'} / ${item.unit} / ${item.packedAmount}）`,
            );
          }
        }
      }
    }

    // 40×60mm 标签：每铝箔袋 1 张 + 每套自封袋封面 1 张
    const labelIng =
      (ruleConfig.supplementLabelIngredientId
        ? ingredientById.get(ruleConfig.supplementLabelIngredientId)
        : null) ??
      rules.find((r) => r.role === 'LABEL')?.ingredient ??
      this.findFallbackLabel(packagingIngredients);
    addNeed(
      `LABEL:${labelIng?.id ?? 'default'}`,
      'LABEL',
      labelIng?.name ?? '40×60 标签',
      bagCount + totalPortions,
      Boolean(labelIng),
    );

    // 10×20cm 补剂自封袋：每份 1 个
    const zipIng =
      (ruleConfig.supplementZipBagIngredientId
        ? ingredientById.get(ruleConfig.supplementZipBagIngredientId)
        : null) ?? this.findFallbackZipBag(packagingIngredients);
    addNeed(
      `ZIP_BAG:${zipIng?.id ?? 'default'}`,
      'ZIP_BAG',
      zipIng?.name ?? '10×20cm 补剂分装自封袋',
      totalPortions,
      Boolean(zipIng),
    );

    // 干燥剂：每个自封袋 1 包
    const desiccantIng =
      (ruleConfig.supplementDesiccantIngredientId
        ? ingredientById.get(ruleConfig.supplementDesiccantIngredientId)
        : null) ??
      rules.find((r) => r.role === 'DESICCANT')?.ingredient ??
      this.findFallbackDesiccant(packagingIngredients);
    addNeed(
      `DESICCANT:${desiccantIng?.id ?? 'default'}`,
      'DESICCANT',
      desiccantIng?.name ?? '干燥剂',
      totalPortions,
      Boolean(desiccantIng),
    );

    // 6 号泡沫箱 & 冰袋（按待发订单数预估）
    if (orders.length > 0) {
      const box6 =
        (ruleConfig.supplementBoxIngredientId
          ? ingredientById.get(ruleConfig.supplementBoxIngredientId)
          : null) ?? this.findFallbackBox6(packagingIngredients);
      addNeed(
        `BOX:${box6?.id ?? 'default'}`,
        'BOX',
        box6?.name ?? '6号泡沫箱',
        orders.length,
        Boolean(box6),
      );
      const iceId = globalConfig.defaultIcePackId || ICE_PACK_INGREDIENT_ID;
      const iceIng = ingredientById.get(iceId);
      addNeed(
        `ICE_PACK:${iceId}`,
        'ICE_PACK',
        iceIng?.name ?? '冰袋',
        orders.length * ruleConfig.supplementIcePacksPerBox,
        Boolean(iceIng),
      );
    }

    const ingredientIds = Array.from(ingredientTotals.values()).map(
      (item) => item.ingredientId,
    );
    const availability =
      await this.inventoryService.getAvailabilityByIngredientIds(ingredientIds);

    return {
      date: TimezoneUtil.shanghaiDateKey(date),
      capacity: Math.max(1, config?.dailyPackingCapacity ?? 30),
      orderCount: orders.length,
      bagCount,
      portionCount: totalPortions,
      ingredientTotals: Array.from(ingredientTotals.values()).map((item) => {
        const stock = availability.get(item.ingredientId);
        const onHand = Number(stock?.onHandQuantityG ?? 0);
        return {
          ingredientId: item.ingredientId,
          name: item.name,
          unit: item.unit,
          quantity: Number(item.quantity.toFixed(3)),
          orderCount: item.orders.size,
          onHand,
          shortage: Math.max(Number((item.quantity - onHand).toFixed(3)), 0),
        };
      }),
      packagingNeeds: Array.from(packagingNeeds.values()),
      missingPouchRules: Array.from(new Set(missingRules)),
      orders: orders.map((order) => ({
        id: order.id,
        orderNo: order.orderNo,
        status: order.status,
        bagCount: order.bagCount,
        portionMultiplier: order.portionMultiplier,
        receiverName:
          (order.shippingAddressSnapshot as any)?.recipientName || '',
      })),
    };
  }

  /**
   * 补剂订单「确认发货」时统一扣减全套包材：
   * 1. 补剂铝箔分装袋（6×8 / 8×11 / 10×15cm）：按每项形态 + 单袋装量匹配，扣 bags 个；
   * 2. 40×60mm 补剂标签：每个铝箔袋 1 张；
   * 3. 10×20cm 补剂分装自封袋：每份 1 个（portionMultiplier）；
   * 4. 干燥剂：每个补剂自封袋 1 包（portionMultiplier）；
   * 5. 外包装（仅正常快递发货扣，自用/无需发货不扣）：6 号泡沫箱 × 箱数(默认1) + 冰袋 × 2/箱（不套保温袋）。
   * 幂等：同一个 sourceId = `${orderId}:supplement` + skipDuplicates 防重。
   */
  async consumePackagingForOrder(
    tx: any,
    orderId: string,
    options?: {
      shippingType?: 'NORMAL' | 'NOT_REQUIRED';
      boxCount?: number | null;
    },
  ): Promise<{ entryCount: number }> {
    const config = await this.globalConfigService.getGlobalConfig();
    const ruleConfig = normalizePackagingDeductionConfig(
      (config as any).packagingDeductionConfig,
    );
    if (
      !config.packagingDeductionEnabled ||
      !ruleConfig.supplementShippingEnabled
    ) {
      this.logger.log(
        `[SupplementPackaging] 补剂包材自动扣减开关关闭，跳过订单 ${orderId}`,
      );
      return { entryCount: 0 };
    }

    const order = await tx.supplementOrder.findUnique({
      where: { id: orderId },
      select: {
        id: true,
        bagCount: true,
        portionMultiplier: true,
        items: {
          select: {
            ingredientId: true,
            name: true,
            unit: true,
            physicalForm: true,
            packedAmount: true,
            bags: true,
          },
        },
      },
    });
    if (!order) return { entryCount: 0 };

    const [rules, packagingIngredients] = await Promise.all([
      tx.supplementPackagingRule?.findMany?.({
        where: { enabled: true },
        include: { ingredient: { select: { id: true, name: true } } },
        orderBy: [{ priority: 'desc' }, { createdAt: 'asc' }],
      }) ?? [],
      tx.ingredient?.findMany?.({
        where: { type: 'PACKAGING' },
        select: { id: true, name: true, productModel: true },
      }) ?? [],
    ]);

    const totals = new Map<string, number>();
    const bump = (ingredientId: string | null | undefined, quantity: number) => {
      if (!ingredientId || quantity <= 0) return;
      totals.set(ingredientId, (totals.get(ingredientId) ?? 0) + quantity);
    };

    let totalFoilBags = 0;

    // 1. 补剂铝箔分装袋（每项按 bags 扣）：
    //    先查带专属「单位匹配」（如平勺）的自定义规则，再走全局 3 档规则，最后兜底通用规则/名称匹配
    const unitSpecificPouchRules = (rules as any[]).filter(
      (r) => r.role === 'POUCH' && Boolean(r.unitPattern && String(r.unitPattern).trim()),
    );
    for (const item of order.items) {
      const bags = Math.max(1, Number(item.bags) || 1);
      totalFoilBags += bags;

      const unitRule = this.resolveRule(
        unitSpecificPouchRules as any,
        'POUCH',
        item.physicalForm,
        item.unit,
        Number(item.packedAmount),
      );
      let pouchId: string | null = unitRule
        ? ((unitRule as any).ingredientId ?? (unitRule as any).ingredient?.id ?? null)
        : null;

      const tierKey = selectSupplementPouchTierKey(
        item.physicalForm,
        Number(item.packedAmount),
        item.unit,
      );
      if (!pouchId) {
        pouchId = this.resolveConfiguredPouchId(ruleConfig, tierKey);
      }

      if (!pouchId) {
        const rule = this.resolveRule(
          rules as any,
          'POUCH',
          item.physicalForm,
          item.unit,
          Number(item.packedAmount),
        );
        if (rule) {
          pouchId = (rule as any).ingredientId ?? (rule as any).ingredient?.id;
        }
      }
      if (!pouchId) {
        pouchId =
          this.findFallbackPouchByTier(packagingIngredients, tierKey)?.id ??
          null;
      }

      if (pouchId) {
        bump(pouchId, bags);
      } else {
        this.logger.warn(
          `[SupplementPackaging] 没有匹配的铝箔分装袋：${item.name}（${item.physicalForm ?? '未填形态'} / ${item.packedAmount}${item.unit}）`,
        );
      }
    }

    const effectiveBagCount =
      totalFoilBags > 0 ? totalFoilBags : Math.max(0, Number(order.bagCount) || 0);
    const portionCount = Math.max(1, Number(order.portionMultiplier) || 1);

    // 2. 40×60mm 标签：每个铝箔分装袋 1 张 + 每套自封袋封面 1 张
    const labelId =
      ruleConfig.supplementLabelIngredientId ??
      (rules.find((row: any) => row.role === 'LABEL') as any)?.ingredientId ??
      this.findFallbackLabel(packagingIngredients)?.id ??
      null;
    bump(labelId, effectiveBagCount + portionCount);

    // 3. 10×20cm 补剂分装自封袋：每份 1 个
    const zipBagId =
      ruleConfig.supplementZipBagIngredientId ??
      this.findFallbackZipBag(packagingIngredients)?.id ??
      null;
    if (zipBagId) {
      bump(zipBagId, portionCount);
    } else {
      this.logger.warn(
        `[SupplementPackaging] 未配置 10×20cm 补剂分装自封袋，订单 ${orderId} 跳过自封袋扣减`,
      );
    }

    // 4. 干燥剂：每个补剂自封袋 1 包（= 份数）
    const desiccantId =
      ruleConfig.supplementDesiccantIngredientId ??
      (rules.find((row: any) => row.role === 'DESICCANT') as any)
        ?.ingredientId ??
      this.findFallbackDesiccant(packagingIngredients)?.id ??
      null;
    bump(desiccantId, portionCount);

    // 5. 外包装（仅正常快递发货扣，自用/无需发货不扣）：6 号泡沫箱 + 2 个冰袋，不套保温袋
    const shippingType = options?.shippingType ?? 'NORMAL';
    if (shippingType !== 'NOT_REQUIRED') {
      const boxCount =
        typeof options?.boxCount === 'number' &&
        Number.isFinite(options.boxCount)
          ? Math.max(0, Math.floor(options.boxCount))
          : 1;
      if (boxCount > 0) {
        const box6Id =
          ruleConfig.supplementBoxIngredientId ??
          this.findFallbackBox6(packagingIngredients)?.id ??
          null;
        if (box6Id) {
          bump(box6Id, boxCount);
        } else {
          this.logger.warn(
            `[SupplementPackaging] 未配置 6 号泡沫箱，订单 ${orderId} 跳过外箱扣减`,
          );
        }
        const icePackId = config.defaultIcePackId || ICE_PACK_INGREDIENT_ID;
        bump(icePackId, boxCount * ruleConfig.supplementIcePacksPerBox);
      }
    }

    const rows = Array.from(totals.entries()).map(
      ([ingredientId, quantity]) => ({
        ingredientId,
        deltaG: -Math.abs(quantity),
        procurementSkuId: null,
        sourceType: 'PACKAGING_CONSUMPTION',
        sourceId: `${orderId}:supplement`,
        sourceVersion: 1,
        costAmount: null,
        createdAt: new Date(),
      }),
    );
    if (rows.length > 0) {
      await tx.inventoryLedgerEntry.createMany({
        data: rows,
        skipDuplicates: true,
      });
    }
    this.logger.log(
      `[SupplementPackaging] 补剂订单 ${orderId} 发货扣包材 ${rows.length} 行（${effectiveBagCount} 铝箔袋 / ${portionCount} 份 / ${shippingType}）`,
    );
    return { entryCount: rows.length };
  }

  /**
   * 按 2026-12-21 包材自动扣减新规则，核算补剂订单/试算的真实内部包材成本（仅后台/毛利分析使用，不展示给顾客）。
   * - 内包装：铝箔分装袋（3 档 + 单位专属规则）+ 40×60mm 标签（每袋 1 张）+ 10×20cm 补剂自封袋（每份 1 个）+ 干燥剂（每份 1 包）
   * - 外包装：正常快递为 6 号泡沫箱 × boxCount（默认 1）+ 冰袋 × supplementIcePacksPerBox/箱（不套保温袋）；自用/无需发货为 0
   */
  async estimatePackagingCost(
    input: {
      items: SupplementPackagingCostLineInput[];
      portionMultiplier?: number;
      bagCount?: number;
      shippingType?: 'NORMAL' | 'NOT_REQUIRED';
      boxCount?: number | null;
    },
    client: Pick<PrismaService, 'supplementPackagingRule' | 'ingredient'> = this.prisma,
  ): Promise<SupplementPackagingCostEstimate> {
    const config = await this.globalConfigService.getGlobalConfig();
    const ruleConfig = normalizePackagingDeductionConfig(
      (config as any).packagingDeductionConfig,
    );

    const [rules, packagingIngredients] = await Promise.all([
      (client as any).supplementPackagingRule?.findMany?.({
        where: { enabled: true },
        include: { ingredient: { select: { id: true, name: true } } },
        orderBy: [{ priority: 'desc' }, { createdAt: 'asc' }],
      }) ?? [],
      (client as any).ingredient?.findMany?.({
        where: { type: 'PACKAGING' },
        select: {
          id: true,
          name: true,
          productModel: true,
          currentPricePerPurchaseUnit: true,
          purchaseToBaseRatio: true,
        },
      }) ?? [],
    ]);

    const byId = new Map<
      string,
      {
        id: string;
        name: string;
        productModel: string | null;
        currentPricePerPurchaseUnit: unknown;
        purchaseToBaseRatio: number;
      }
    >(packagingIngredients.map((item: any) => [item.id, item]));

    const roundMoney = (v: number) => Math.round(v * 100) / 100;
    const roundUnit = (v: number) => Math.round(v * 10000) / 10000;

    const aggregated = new Map<
      string,
      { role: PackagingRoleCode; ingredientId: string; quantity: number }
    >();
    const bump = (
      role: PackagingRoleCode,
      ingredientId: string | null | undefined,
      quantity: number,
    ) => {
      if (!ingredientId || quantity <= 0) return;
      const key = `${role}|${ingredientId}`;
      const existing = aggregated.get(key);
      if (existing) {
        existing.quantity += quantity;
      } else {
        aggregated.set(key, { role, ingredientId, quantity });
      }
    };

    const unitSpecificPouchRules = (rules as any[]).filter(
      (r) =>
        r.role === 'POUCH' &&
        Boolean(r.unitPattern && String(r.unitPattern).trim()),
    );

    let totalFoilBags = 0;
    for (const item of input.items || []) {
      const bags = Math.max(1, Math.floor(Number(item.bags) || 1));
      totalFoilBags += bags;

      const unitRule = this.resolveRule(
        unitSpecificPouchRules as any,
        'POUCH',
        item.physicalForm,
        item.unit,
        Number(item.packedAmount),
      );
      let pouchId: string | null = unitRule
        ? ((unitRule as any).ingredientId ?? (unitRule as any).ingredient?.id ?? null)
        : null;

      const tierKey = selectSupplementPouchTierKey(
        item.physicalForm,
        Number(item.packedAmount),
        item.unit,
      );
      if (!pouchId) {
        pouchId = this.resolveConfiguredPouchId(ruleConfig, tierKey);
      }
      if (!pouchId) {
        const rule = this.resolveRule(
          rules as any,
          'POUCH',
          item.physicalForm,
          item.unit,
          Number(item.packedAmount),
        );
        if (rule) {
          pouchId = (rule as any).ingredientId ?? (rule as any).ingredient?.id;
        }
      }
      if (!pouchId) {
        pouchId =
          this.findFallbackPouchByTier(packagingIngredients, tierKey)?.id ??
          null;
      }
      bump('POUCH', pouchId, bags);
    }

    const effectiveBagCount =
      totalFoilBags > 0
        ? totalFoilBags
        : Math.max(0, Math.floor(Number(input.bagCount) || 0));
    const portionCount = Math.max(
      1,
      Math.floor(Number(input.portionMultiplier) || 1),
    );

    const labelId =
      ruleConfig.supplementLabelIngredientId ??
      (rules.find((row: any) => row.role === 'LABEL') as any)?.ingredientId ??
      this.findFallbackLabel(packagingIngredients)?.id ??
      null;
    bump('LABEL', labelId, effectiveBagCount + portionCount);

    const zipBagId =
      ruleConfig.supplementZipBagIngredientId ??
      this.findFallbackZipBag(packagingIngredients)?.id ??
      null;
    bump('ZIP_BAG', zipBagId, portionCount);

    const desiccantId =
      ruleConfig.supplementDesiccantIngredientId ??
      (rules.find((row: any) => row.role === 'DESICCANT') as any)
        ?.ingredientId ??
      this.findFallbackDesiccant(packagingIngredients)?.id ??
      null;
    bump('DESICCANT', desiccantId, portionCount);

    const shippingType = input.shippingType ?? 'NORMAL';
    const effectiveBoxCount =
      shippingType === 'NOT_REQUIRED'
        ? 0
        : typeof input.boxCount === 'number' && Number.isFinite(input.boxCount)
          ? Math.max(0, Math.floor(input.boxCount))
          : 1;

    if (effectiveBoxCount > 0) {
      const box6Id =
        ruleConfig.supplementBoxIngredientId ??
        this.findFallbackBox6(packagingIngredients)?.id ??
        null;
      bump('BOX', box6Id, effectiveBoxCount);

      const icePackId = config.defaultIcePackId || ICE_PACK_INGREDIENT_ID;
      bump(
        'ICE_PACK',
        icePackId,
        effectiveBoxCount * ruleConfig.supplementIcePacksPerBox,
      );
    }

    const items: SupplementPackagingCostItem[] = [];
    let innerRaw = 0;
    let outerRaw = 0;

    for (const entry of aggregated.values()) {
      const ing = byId.get(entry.ingredientId);
      if (!ing) continue;
      const unitCostRaw =
        perBaseUnitCost(
          ing.currentPricePerPurchaseUnit != null
            ? Number(ing.currentPricePerPurchaseUnit)
            : null,
          ing.purchaseToBaseRatio,
        ) ?? 0;
      const costRaw = unitCostRaw * entry.quantity;
      if (entry.role === 'BOX' || entry.role === 'ICE_PACK') {
        outerRaw += costRaw;
      } else {
        innerRaw += costRaw;
      }
      items.push({
        role: entry.role,
        ingredientId: ing.id,
        name: ing.name,
        spec: ing.productModel ?? null,
        quantity: entry.quantity,
        unitCost: roundUnit(unitCostRaw),
        cost: roundUnit(costRaw),
      });
    }

    return {
      totalCost: roundMoney(innerRaw + outerRaw),
      innerCost: roundMoney(innerRaw),
      outerCost: roundMoney(outerRaw),
      shippingType,
      boxCount: effectiveBoxCount,
      items,
    };
  }

  private resolveRule(
    rules: Array<{
      id: string;
      role: string;
      physicalForm: string | null;
      unitPattern: string | null;
      minAmount: number | null;
      maxAmount: number | null;
      priority: number;
      ingredient: { name: string };
    }>,
    role: 'POUCH' | 'DESICCANT' | 'LABEL',
    physicalForm: string | null,
    unit: string,
    amount: number,
  ) {
    return rules
      .filter((rule) => rule.role === role)
      .filter(
        (rule) => !rule.physicalForm || rule.physicalForm === physicalForm,
      )
      .filter(
        (rule) =>
          !rule.unitPattern ||
          unit.toLowerCase().includes(rule.unitPattern.toLowerCase()),
      )
      .filter((rule) => rule.minAmount === null || amount >= rule.minAmount)
      .filter((rule) => rule.maxAmount === null || amount <= rule.maxAmount)
      .sort((a, b) => {
        if (b.priority !== a.priority) return b.priority - a.priority;
        const aSpan = (a.maxAmount ?? Infinity) - (a.minAmount ?? 0);
        const bSpan = (b.maxAmount ?? Infinity) - (b.minAmount ?? 0);
        return aSpan - bSpan;
      })[0];
  }

  private toDto(row: {
    id: string;
    role: string;
    ingredientId: string;
    physicalForm: string | null;
    unitPattern: string | null;
    minAmount: number | null;
    maxAmount: number | null;
    priority: number;
    enabled: boolean;
    note: string | null;
    ingredient: {
      name: string;
      brand: string | null;
      productModel: string | null;
    };
  }): PackagingRuleDto {
    return {
      id: row.id,
      role: row.role as 'POUCH' | 'DESICCANT' | 'LABEL',
      ingredientId: row.ingredientId,
      ingredientName: row.ingredient.name,
      ingredientSpec: row.ingredient.productModel,
      ingredientBrand: row.ingredient.brand,
      physicalForm: row.physicalForm,
      unitPattern: row.unitPattern,
      minAmount: row.minAmount,
      maxAmount: row.maxAmount,
      priority: row.priority,
      enabled: row.enabled,
      note: row.note,
    };
  }
}
