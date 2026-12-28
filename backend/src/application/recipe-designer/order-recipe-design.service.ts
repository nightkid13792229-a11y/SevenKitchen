/**
 * 订单绑定食谱设计 · 订单设计工作台（2026-10-22 · Task 3）。
 *
 * 职责：
 *  · 解析订单上下文（对外单号 → 定制单主键），锁定订单与狗狗；
 *  · 一个槽位 = 一个订单绑定 `RecipeSeries` + 一个 `DesignRecipe` 草稿；
 *  · 从模板复制（复用 RecipeDesignerService 的复制逻辑，不重复映射原料）；
 *  · 「加入待提交」把草稿发布成私密定制食谱，但**不挂订单、不交付、不发通知**；
 *  · 移除未交付的槽位并清理系列 / 草稿 / 暂存食谱。
 *
 * 容量与状态口径（设计文档 §5.5 / §6.3）：
 *  · `PAID` / `IN_PROGRESS` 才允许设计；
 *  · 待提交槽位（EDITING + READY）不超过本单份数；
 *  · 已就绪（READY）份数不能超过本单份数；
 *  · 最终批量交付由 Task 4 负责，本服务绝不调用订单页的交付逻辑。
 */
import {
  BadRequestException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import {
  CustomRecipeStatus,
  OrderRecipeDesignStatus,
} from '@prisma/client';
import { PrismaService } from '../../infrastructure/prisma.service';
import {
  SCENARIO_TO_SERIES_LIFE_STAGE,
  type FediafDogScenarioForSeries,
} from '../../domain/recipe/recipe-series';
import { CustomRecipeService } from '../custom-recipe/custom-recipe.service';
import { OrderDesignSubmitService } from '../custom-recipe/order-design-submit.service';
import { OrderRecipeTemplateService } from './order-recipe-template.service';
import { RecipeDesignerService } from './recipe-designer.service';

/** 工作台里的一个待提交槽位。 */
export interface OrderDesignWorkspaceSlot {
  /** `order_recipe_design.id` */
  designId: string;
  seriesId: string;
  draftId: string;
  name: string;
  status: OrderRecipeDesignStatus;
  /** 加入待提交后生成的私密食谱 `recipe.id`（未就绪为 null） */
  recipeId: string | null;
  sourceRecipeId: string | null;
  stageWarning: string | null;
  /** 加入待提交时记录的草稿内容版本 */
  stagedContentRevision: number | null;
  /** 草稿当前内容版本 */
  currentContentRevision: number | null;
  /** 加入待提交后草稿又改过 */
  stale: boolean;
  /** 营养评估是否已全部达标（未评估或旧草稿为 null） */
  isCompliant?: boolean | null;
  /** 草稿是否配置了特殊营养目标 */
  hasClinicalPlan?: boolean;
  /** 排名前 3 的天然食材名称摘要 */
  coreFoodsSummary?: string[];
  updatedAt: Date;
}

export interface OrderDesignWorkspace {
  /** 对外订单号（不是 uuid） */
  orderId: string;
  dogId: string;
  dogName: string;
  /** 本单份数（`recipe_quantity`） */
  quantity: number;
  /** 已就绪份数（status = READY） */
  readyCount: number;
  /**
   * 订单当前状态（2026-11-24）。
   *
   * 编辑器 / 工作台要据此区分「首次交付」与「售后改稿重新交付」：
   * 已交付（含已完成）的订单不能走「最终提交并交付」。
   */
  orderStatus: CustomRecipeStatus;
  /**
   * 本单正在进行的调整单 id（2026-11-24）。
   *
   * 只有**已经打开改稿**（槽位带 `revisionDeliveryItemId`）且售后仍是
   * 受理中 / 处理中时才返回；上线检查据此给出「重新交付给顾客」。
   */
  openAftersaleId: string | null;
  /** 管理员内部自用单标识 */
  isSelfUse: boolean;
  slots: OrderDesignWorkspaceSlot[];
}

export interface CreateOrderDesignFromTemplateInput {
  /** 模板食谱版本行主键 `recipe.id` */
  sourceRecipeId: string;
  /** 可选自定义名称；不填则用「{狗名}定制 · {模板名}」 */
  name?: string;
}

export interface CreateOrderDesignResult {
  seriesId: string;
  draftId: string;
  stageWarning: string | null;
}

export interface StageOrderDesignResult {
  status: 'READY';
  /** 私密食谱 `recipe.id`（与 `order_recipe_design.recipe_id` 一致） */
  recipeId: string;
  readyCount: number;
}

export interface StageAndDeliverOrderDesignResult {
  staged: {
    status: string;
    recipeId: string;
    readyCount: number;
  };
  delivered: boolean;
  readyCount?: number;
  requiredCount?: number;
  message?: string;
  delivery?: unknown;
}

/**
 * 更换本单设计的生命阶段（2026-10-30）。
 *
 * 与产品线的「切换阶段」不同：订单定制是单份设计，换阶段直接改**同一份草稿**
 * （原料 / 排序 / 克数 / 展示资料一律不动），所以订单卡片指向的草稿不会变，
 * 「编辑器里看到的」「加入待提交取走的」「最终交付给顾客的」永远是同一份。
 */
export interface SwitchOrderDesignStageInput {
  orderId: string;
  designId: string;
  /** FEDIAF 情境代码（与产品线阶段下拉同一套代码） */
  scenario: string;
  access: { userId: string; role?: string | null };
}

export interface SwitchOrderDesignStageResult {
  designId: string;
  draftId: string;
  /** READY 的槽位换阶段后会退回 EDITING，需要重新加入待提交 */
  status: OrderRecipeDesignStatus;
  scenario: string;
  /** 换阶段后草稿的系列生命阶段代码 */
  lifeStage: string;
  /** 与新阶段比对后重算的提示；null = 与本单狗狗阶段一致 */
  stageWarning: string | null;
}

interface OrderDesignContext {
  id: string;
  orderId: string;
  customerId: string;
  dogId: string;
  status: CustomRecipeStatus;
  recipeQuantity: number;
  isSelfUse?: boolean;
  dog: { id: string; name: string } | null;
}

const DESIGNABLE_ORDER_STATUSES = new Set<CustomRecipeStatus>([
  CustomRecipeStatus.PAID,
  CustomRecipeStatus.IN_PROGRESS,
]);

@Injectable()
export class OrderRecipeDesignService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly customRecipeService: CustomRecipeService,
    private readonly recipeDesignerService: RecipeDesignerService,
    private readonly orderRecipeTemplateService: OrderRecipeTemplateService,
    @Optional()
    private readonly orderDesignSubmitService?: OrderDesignSubmitService,
  ) {}

  /**
   * 订单设计工作台：订单 / 狗狗 / 份数 / 已就绪份数 + 全部槽位。
   *
   * 只读接口不限制订单状态（已交付订单仍可回看工作台），
   * 写操作统一走 `assertOrderAllowsDesign`。
   */
  async getWorkspace(orderId: string): Promise<OrderDesignWorkspace> {
    const order = await this.resolveOrder(orderId);
    const slots = await this.prisma.orderRecipeDesign.findMany({
      where: {
        orderId: order.id,
        status: { not: OrderRecipeDesignStatus.REMOVED },
      },
      include: {
        series: { select: { name: true } },
        designDraft: {
          select: {
            name: true,
            updatedAt: true,
            contentRevision: true,
            isCompliant: true,
            clinicalPlanJson: true,
            items: {
              where: { includeInAssessment: true },
              orderBy: [{ weightG: 'desc' }],
              select: {
                weightG: true,
                ingredient: { select: { name: true, type: true } },
              },
            },
          },
        },
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });

    /**
     * 售后改稿的进行中调整单（2026-11-24）。
     *
     * 只有**已经打开改稿**的槽位（`revisionDeliveryItemId` 有值）才去找：
     * 老订单 / 顾客没打开设计器的调整单没有槽位可改，不该在上线检查里
     * 给出「重新交付」——那种单仍走售后待办的老路。
     */
    const revisionItemId =
      slots.find((slot) => slot.revisionDeliveryItemId)
        ?.revisionDeliveryItemId ?? null;
    const openAftersale = revisionItemId
      ? await this.prisma.customRecipeAftersale.findFirst({
          where: {
            orderId: order.id,
            type: 'ADJUST_RECIPE',
            status: { in: ['ACCEPTED', 'PROCESSING'] },
            deliveryItemIds: { has: revisionItemId },
          },
          select: { id: true },
          orderBy: { createdAt: 'desc' },
        })
      : null;

    return {
      orderId: order.orderId,
      dogId: order.dogId,
      dogName: order.dog?.name ?? '',
      quantity: order.recipeQuantity,
      readyCount: slots.filter(
        (slot) => slot.status === OrderRecipeDesignStatus.READY,
      ).length,
      orderStatus: order.status,
      openAftersaleId: openAftersale?.id ?? null,
      isSelfUse: Boolean(order.isSelfUse),
      slots: slots.map((slot) => ({
        designId: slot.id,
        seriesId: slot.seriesId,
        draftId: slot.designDraftId,
        name:
          slot.designDraft?.name?.trim() || slot.series?.name?.trim() || '',
        status: slot.status,
        recipeId: slot.recipeId,
        sourceRecipeId: slot.sourceRecipeId,
        stageWarning: slot.stageWarning,
        stagedContentRevision: slot.stagedContentRevision ?? null,
        currentContentRevision: slot.designDraft?.contentRevision ?? null,
        stale:
          slot.status === OrderRecipeDesignStatus.READY &&
          slot.stagedContentRevision !== null &&
          slot.designDraft?.contentRevision !== undefined &&
          slot.stagedContentRevision !== slot.designDraft.contentRevision,
        isCompliant:
          typeof (slot.designDraft as any)?.isCompliant === 'boolean'
            ? (slot.designDraft as any).isCompliant
            : null,
        hasClinicalPlan: Boolean((slot.designDraft as any)?.clinicalPlanJson),
        coreFoodsSummary: Array.isArray((slot.designDraft as any)?.items)
          ? ((slot.designDraft as any).items as Array<{
              ingredient?: { name?: string | null; type?: string | null } | null;
            }>)
              .filter((item) => item.ingredient?.type !== 'SUPPLEMENT' && item.ingredient?.name)
              .map((item) => String(item.ingredient!.name).trim())
              .filter((name, idx, arr) => Boolean(name) && arr.indexOf(name) === idx)
              .slice(0, 3)
          : [],
        updatedAt: slot.designDraft?.updatedAt ?? slot.updatedAt,
      })),
    };
  }

  /**
   * 从已有食谱模板创建一个订单绑定草稿。
   *
   * 模板必须是 PUBLIC / PRIVATE_CUSTOM；原食谱不做任何修改。
   * 阶段不一致只把提示写进槽位（`stageWarning`），绝不阻断创建。
   */
  async createFromTemplate(
    orderId: string,
    input: CreateOrderDesignFromTemplateInput,
    operatorId: string,
  ): Promise<CreateOrderDesignResult> {
    const order = await this.resolveOrder(orderId);
    this.assertOrderAllowsDesign(order);
    const sourceRecipeId = input.sourceRecipeId?.trim();
    if (!sourceRecipeId) {
      throw new BadRequestException('请选择模板食谱');
    }

    await this.assertSlotCapacity(order);

    const comparison =
      await this.orderRecipeTemplateService.compareOrderTemplateStage(
        order.orderId,
        sourceRecipeId,
      );

    const created =
      await this.recipeDesignerService.createOrderBoundSeriesDesign({
        customOrderId: order.id,
        dogId: order.dogId,
        dogName: order.dog?.name ?? '',
        orderQuantity: order.recipeQuantity,
        createdBy: operatorId,
        name: input.name,
        sourceRecipeId,
        defaultLifeStage: comparison.dogStage,
      });

    try {
      await this.prisma.orderRecipeDesign.create({
        data: {
          orderId: order.id,
          dogId: order.dogId,
          seriesId: created.seriesId,
          designDraftId: created.draftId,
          sourceRecipeId: created.sourceRecipeId,
          sourceRecipeVersion: created.sourceRecipeVersion,
          sourceKind: created.sourceKind,
          status: OrderRecipeDesignStatus.EDITING,
          stageWarning: comparison.warning,
          createdBy: operatorId,
        },
      });
    } catch (error) {
      // 槽位没写成功就不要留下孤儿系列/草稿。
      await this.recipeDesignerService
        .deleteOrderBoundSeriesDesign(created.seriesId, created.draftId)
        .catch(() => undefined);
      if (String((error as any)?.message || '').includes('订单份数已满')) {
        throw new BadRequestException(
          `本单最多设计 ${order.recipeQuantity} 份，当前已经达到上限`,
        );
      }
      throw error;
    }

    return {
      seriesId: created.seriesId,
      draftId: created.draftId,
      stageWarning: comparison.warning,
    };
  }

  /** 创建空白订单绑定草稿（同一订单可有多份独立草稿）。 */
  async createBlank(
    orderId: string,
    operatorId: string,
  ): Promise<{ seriesId: string; draftId: string }> {
    const order = await this.resolveOrder(orderId);
    this.assertOrderAllowsDesign(order);
    await this.assertSlotCapacity(order);

    // 空白草稿默认用订单狗狗的当前阶段；阶段只是初始场景，可在编辑器里改。
    const dogStage = await this.orderRecipeTemplateService
      .compareStage(null, order.dogId)
      .then((comparison) => comparison.dogStage);

    const created =
      await this.recipeDesignerService.createOrderBoundSeriesDesign({
        customOrderId: order.id,
        dogId: order.dogId,
        dogName: order.dog?.name ?? '',
        orderQuantity: order.recipeQuantity,
        createdBy: operatorId,
        defaultLifeStage: dogStage,
      });

    try {
      await this.prisma.orderRecipeDesign.create({
        data: {
          orderId: order.id,
          dogId: order.dogId,
          seriesId: created.seriesId,
          designDraftId: created.draftId,
          status: OrderRecipeDesignStatus.EDITING,
          createdBy: operatorId,
        },
      });
    } catch (error) {
      await this.recipeDesignerService
        .deleteOrderBoundSeriesDesign(created.seriesId, created.draftId)
        .catch(() => undefined);
      if (String((error as any)?.message || '').includes('订单份数已满')) {
        throw new BadRequestException(
          `本单最多设计 ${order.recipeQuantity} 份，当前已经达到上限`,
        );
      }
      throw error;
    }

    return { seriesId: created.seriesId, draftId: created.draftId };
  }

  /**
   * 加入本单待提交仓库：
   *  · 生成/更新该草稿对应的私密定制食谱（不挂 customOrderId）；
   *  · 槽位转 READY，订单保持 IN_PROGRESS；
   *  · 不交付、不发通知。
   *
   * 幂等：槽位已经是 READY 且草稿此后没有修改时，直接返回原结果，
   * 不重复生成版本、不重复发任何通知。
   */
  /**
   * 售后改稿：重新打开已交付订单里的某一份设计。
   *
   * 只把对应 OrderRecipeDesign 从 DELIVERED 改回 EDITING；
   * 设计草稿 / 私密食谱保持原记录，重新入仓时沿用同一份草稿，
   * 私密食谱版本会递增，交付明细仍指向同一 recipe 行。
   */
  async reopenForAftersale(input: {
    aftersaleId: string;
    deliveryItemId?: string | null;
    operatorId: string;
  }): Promise<{
    orderId: string;
    orderUuid: string;
    designId: string;
    seriesId: string;
    draftId: string;
    deliveryItemId: string | null;
    recipeId: string;
  }> {
    const aftersale = await this.prisma.customRecipeAftersale.findUnique({
      where: { id: input.aftersaleId },
      include: {
        order: {
          select: {
            id: true,
            orderId: true,
            status: true,
          },
        },
      },
    });
    if (!aftersale) {
      throw new NotFoundException('售后单不存在');
    }
    if (!['ACCEPTED', 'PROCESSING'].includes(aftersale.status)) {
      throw new BadRequestException('请先受理售后，再修改食谱');
    }

    let deliveryItemIds = Array.isArray(aftersale.deliveryItemIds)
      ? aftersale.deliveryItemIds
      : [];
    let selectedDeliveryItemId = String(
      input.deliveryItemId ?? deliveryItemIds[0] ?? '',
    ).trim();

    /**
     * 售后提交后可能又发生过一次重新交付，旧明细 id 已不在最新批次。
     * 打开改稿时按 recipe 行映射到最新批次 id，避免后续重交时报
     * “选中的食谱不在本次交付里”。
     */
    if (deliveryItemIds.length > 0) {
      const [oldItems, latestBatch] = await Promise.all([
        this.prisma.customRecipeDeliveryItem.findMany({
          where: { id: { in: deliveryItemIds } },
          select: { id: true, recipeId: true },
        }),
        this.prisma.customRecipeDeliveryBatch.findFirst({
          where: { orderId: aftersale.order.id },
          orderBy: { version: 'desc' },
          select: {
            items: { select: { id: true, recipeId: true } },
          },
        }),
      ]);
      const oldById = new Map(oldItems.map((item) => [item.id, item]));
      const latestByRecipeId = new Map(
        (latestBatch?.items ?? []).map((item) => [item.recipeId, item.id]),
      );
      const mappedIds = deliveryItemIds.map((id) => {
        const recipeId = oldById.get(id)?.recipeId;
        return recipeId ? (latestByRecipeId.get(recipeId) ?? id) : id;
      });
      if (mappedIds.some((id, index) => id !== deliveryItemIds[index])) {
        const selectedIndex = deliveryItemIds.indexOf(selectedDeliveryItemId);
        deliveryItemIds = mappedIds;
        selectedDeliveryItemId =
          selectedIndex >= 0
            ? mappedIds[selectedIndex]
            : (mappedIds[0] ?? '');
        await this.prisma.customRecipeAftersale.update({
          where: { id: aftersale.id },
          data: { deliveryItemIds: mappedIds },
        });
      }
    }

    let deliveryRecipeId: string | null = null;
    if (deliveryItemIds.length > 0) {
      if (
        !selectedDeliveryItemId ||
        !deliveryItemIds.includes(selectedDeliveryItemId)
      ) {
        throw new BadRequestException('请选择本次售后要修改的那一份食谱');
      }
      const deliveryItem = await this.prisma.customRecipeDeliveryItem.findUnique({
        where: { id: selectedDeliveryItemId },
        select: { id: true, batchId: true, recipeId: true },
      });
      if (!deliveryItem) {
        throw new NotFoundException('交付明细不存在');
      }
      deliveryRecipeId = deliveryItem.recipeId;
    } else if (aftersale.deliveryId) {
      const legacyDelivery = await this.prisma.customRecipeDelivery.findUnique({
        where: { id: aftersale.deliveryId },
        select: { recipeId: true },
      });
      if (!legacyDelivery) {
        throw new NotFoundException('交付记录不存在');
      }
      deliveryRecipeId = legacyDelivery.recipeId;
    } else {
      throw new BadRequestException('这条售后没有关联可修改的交付食谱');
    }

    const slot = await this.prisma.orderRecipeDesign.findFirst({
      where: {
        orderId: aftersale.order.id,
        recipeId: deliveryRecipeId,
      },
      select: {
        id: true,
        seriesId: true,
        designDraftId: true,
        recipeId: true,
        status: true,
      },
    });
    if (!slot) {
      throw new NotFoundException('找不到这份交付对应的设计槽位');
    }

    /**
     * 售后改稿必须开新版本：旧 Recipe 行保持冻结，交付页继续读旧快照；
     * 只有重新交付时才把订单/批次切到新 Recipe。
     *
     * ## 但草稿已经是「可编辑」时不能再开修订（2026-10-28 修）
     *
     * 「订单设计」流程里的草稿在交付后仍是 NEEDS_REVIEW（交付的是它当时
     * 生成的私密 Recipe 快照，草稿本身没被正式发布）。此时再调用
     * `createRevisionDraft` 会被守卫挡下 ——「只有已发布食谱可以创建修订草稿」，
     * 结果就是员工在后台一点「修改食谱」就报错，改稿根本走不下去。
     *
     * 口径：
     *   · 草稿已 PUBLISHED（老的正式食谱）→ 照旧开修订，把线上那版冻结；
     *   · 草稿还没发布过（本单设计的工作稿）→ **直接复用**，
     *     它本来就是可编辑的，再复制一份只会让"当前该改哪一份"变得含糊。
     */
    const slotDraft = await this.prisma.designRecipe.findUnique({
      where: { id: slot.designDraftId },
      select: { id: true, status: true },
    });
    if (!slotDraft) {
      throw new NotFoundException('设计槽位指向的草稿已不存在');
    }

    const workingDraftId = this.isPublishedDraftStatus(slotDraft.status)
      ? (
          await this.recipeDesignerService.createRevisionDraft(
            slot.designDraftId,
            { userId: input.operatorId, role: 'ADMIN' },
          )
        ).id
      : slotDraft.id;

    await this.prisma.orderRecipeDesign.update({
      where: { id: slot.id },
      data: {
        status: OrderRecipeDesignStatus.EDITING,
        designDraftId: workingDraftId,
        revisionDeliveryItemId: selectedDeliveryItemId || null,
      },
    });

    return {
      orderId: aftersale.order.orderId,
      orderUuid: aftersale.order.id,
      designId: slot.id,
      seriesId: slot.seriesId,
      draftId: workingDraftId,
      deliveryItemId: selectedDeliveryItemId || null,
      recipeId: deliveryRecipeId,
    };
  }

  /** 草稿是否已是「正式发布」状态（只有这种才需要另开修订） */
  private isPublishedDraftStatus(status: string | null | undefined): boolean {
    return String(status ?? '').toUpperCase() === 'PUBLISHED';
  }

  async stageDraft(
    orderId: string,
    designId: string,
    operatorId: string,
    reviewNote?: string,
  ): Promise<StageOrderDesignResult> {
    const order = await this.resolveOrder(orderId);

    const slot = await this.prisma.orderRecipeDesign.findUnique({
      where: { id: designId },
      include: {
        designDraft: { select: { updatedAt: true } },
      },
    });
    const normalizedSlot = this.assertSlotBelongsToOrder(slot, order.id);
    /**
     * 售后改稿（2026-11-24 修）：已交付订单上的改稿槽位也允许重新入仓。
     *
     * 原来的写法是「只要槽位不是 EDITING 就按正常设计单校验订单状态」，
     * 于是一旦售后改稿已经加入过待提交（READY），再改配方就再也入不了仓 ——
     * 报「订单已交付，不能再设计食谱」，而那条售后还在进行中。
     *
     * 口径：槽位带 `revisionDeliveryItemId` = 这是售后打开的改稿，
     * 只要订单没取消就允许（重新）入仓；其余槽位仍按原规则拦。
     */
    const isAftersaleRevision = Boolean(normalizedSlot.revisionDeliveryItemId);
    if (normalizedSlot.status !== OrderRecipeDesignStatus.EDITING) {
      if (!isAftersaleRevision) {
        this.assertOrderAllowsDesign(order);
      } else if (order.status === CustomRecipeStatus.CANCELLED) {
        throw new BadRequestException('订单已取消，不能再设计食谱');
      }
    }
    if (normalizedSlot.status === OrderRecipeDesignStatus.DELIVERED) {
      throw new BadRequestException('该份食谱已交付，不能重复加入待提交');
    }
    if (normalizedSlot.status === OrderRecipeDesignStatus.REMOVED) {
      throw new NotFoundException('待提交食谱不存在');
    }
    const counts = await this.loadSlotCounts(order.id);

    if (
      normalizedSlot.status === OrderRecipeDesignStatus.READY &&
      normalizedSlot.recipeId
    ) {
      // 没改过草稿 = 幂等返回；改过则允许重新生成私密食谱版本（仍不通知）。
      if (
        !normalizedSlot.designDraft ||
        normalizedSlot.designDraft.updatedAt <= normalizedSlot.updatedAt
      ) {
        return {
          status: 'READY',
          recipeId: normalizedSlot.recipeId,
          readyCount: counts.ready,
        };
      }
    } else if (counts.ready >= order.recipeQuantity) {
      throw new BadRequestException(
        `本单共 ${order.recipeQuantity} 份，已全部就绪，等待管理员提交`,
      );
    }

    const published = await this.recipeDesignerService.publishOrderDesignSlot({
      draftId: normalizedSlot.designDraftId,
      customerId: order.customerId,
      dogId: order.dogId,
      operatorId,
      reviewNote,
    });

    await this.prisma.orderRecipeDesign.update({
      where: { id: normalizedSlot.id },
      data: {
        status: OrderRecipeDesignStatus.READY,
        recipeId: published.recipeRowId,
        stagedContentRevision: published.contentRevision,
      },
    });

    return {
      status: 'READY',
      recipeId: published.recipeRowId,
      readyCount:
        normalizedSlot.status === OrderRecipeDesignStatus.READY
          ? counts.ready
          : counts.ready + 1,
    };
  }

  async stageAndDeliverOrderDesign(
    orderId: string,
    designId: string,
    operatorId: string,
    options?: { reviewNote?: string; deliver?: boolean },
  ): Promise<StageAndDeliverOrderDesignResult> {
    const staged = await this.stageDraft(
      orderId,
      designId,
      operatorId,
      options?.reviewNote,
    );

    if (options?.deliver === false || !this.orderDesignSubmitService) {
      return {
        staged,
        delivered: false,
        readyCount: staged.readyCount,
        message: '已加入本单待提交仓库',
      };
    }

    const workspace = await this.getWorkspace(orderId);
    if (workspace.orderStatus === 'DELIVERED') {
      return {
        staged,
        delivered: false,
        readyCount: workspace.readyCount,
        requiredCount: workspace.quantity,
        message: '已重新加入待提交（原订单已交付，请在售后单内完成重新交付）',
      };
    }

    const hasPendingOrStale =
      workspace.readyCount < workspace.quantity ||
      workspace.slots.some((slot) => slot.status !== 'READY' || slot.stale);

    if (hasPendingOrStale) {
      return {
        staged,
        delivered: false,
        readyCount: workspace.readyCount,
        requiredCount: workspace.quantity,
        message: `已加入待提交；本单共 ${workspace.quantity} 份，当前已有 ${workspace.readyCount} 份就绪，请补齐其余份数后再整批交付。`,
      };
    }

    const delivery = await this.orderDesignSubmitService.submitOrderDesigns(
      orderId,
      operatorId,
    );
    return {
      staged,
      delivered: true,
      readyCount: workspace.readyCount,
      requiredCount: workspace.quantity,
      delivery,
    };
  }

  /**
   * 切换本单设计的生命阶段（2026-10-30）。
   *
   * 为什么是「原地换」而不是「另开一份阶段性草稿」：
   * 订单卡片（`order_recipe_design.designDraftId`）锁着这一份草稿，
   * 另开草稿就会让「界面看到的」和「加入待提交取走的」不是同一份。
   *
   * 口径：
   *  · 只改草稿的 `fediafDogScenario` / `seriesLifeStage` / `applicableLifeStages`，
   *    原料、排序、克数、展示资料全部保留；
   *  · READY 的槽位先退回 EDITING 并清掉按旧阶段生成的暂存私密食谱，
   *    免得交付时带出旧阶段的配比；
   *  · 已交付（DELIVERED）不允许换，走售后改稿重新打开后再换；
   *  · 换完按新阶段与本单狗狗重新比对，`stageWarning` 跟着重算。
   */
  async switchStage(
    input: SwitchOrderDesignStageInput,
  ): Promise<SwitchOrderDesignStageResult> {
    const order = await this.resolveOrder(input.orderId);
    const requested = String(input.scenario ?? '').trim();
    const scenario = requested as FediafDogScenarioForSeries;
    const lifeStage = SCENARIO_TO_SERIES_LIFE_STAGE[scenario];
    if (!lifeStage) {
      throw new BadRequestException('暂不支持这个生命阶段');
    }

    const slot = await this.prisma.orderRecipeDesign.findUnique({
      where: { id: input.designId },
      select: {
        id: true,
        orderId: true,
        seriesId: true,
        designDraftId: true,
        recipeId: true,
        status: true,
        stageWarning: true,
        designDraft: {
          select: {
            id: true,
            seriesId: true,
            fediafDogScenario: true,
          },
        },
      },
    });
    const normalizedSlot = this.assertSlotBelongsToOrder(slot, order.id);

    if (normalizedSlot.status === OrderRecipeDesignStatus.DELIVERED) {
      throw new BadRequestException(
        '这份食谱已经交付，不能切换生命阶段；如需改稿请走售后',
      );
    }
    if (normalizedSlot.status === OrderRecipeDesignStatus.REMOVED) {
      throw new NotFoundException('待提交食谱不存在');
    }
    if (!normalizedSlot.designDraft) {
      throw new NotFoundException('设计槽位指向的草稿已不存在');
    }
    // 与 stageDraft 同一口径：已交付订单只有在售后改回 EDITING 后才放行
    if (normalizedSlot.status !== OrderRecipeDesignStatus.EDITING) {
      this.assertOrderAllowsDesign(order);
    }

    // 已经是这个阶段：不重复 +1 内容版本，也不动槽位
    if (normalizedSlot.designDraft.fediafDogScenario === scenario) {
      return {
        designId: normalizedSlot.id,
        draftId: normalizedSlot.designDraftId,
        status: normalizedSlot.status,
        scenario,
        lifeStage,
        stageWarning: normalizedSlot.stageWarning,
      };
    }

    const comparison = await this.orderRecipeTemplateService.compareStage(
      lifeStage,
      order.dogId,
    );

    /**
     * 先撤掉待提交产物再改草稿：即便后面的更新失败，
     * 也只会留下一份「编辑中、需要重新加入」的槽位，
     * 绝不会留下「READY 但内容是旧阶段」的隐患。
     */
    if (normalizedSlot.status === OrderRecipeDesignStatus.READY) {
      await this.prisma.$transaction(async (tx) => {
        if (normalizedSlot.recipeId) {
          await tx.recipe.deleteMany({
            where: {
              id: normalizedSlot.recipeId,
              sourceDesignRecipeId: normalizedSlot.designDraftId,
            },
          });
        }
        await tx.orderRecipeDesign.update({
          where: { id: normalizedSlot.id },
          data: {
            status: OrderRecipeDesignStatus.EDITING,
            recipeId: null,
          },
        });
      });
    }

    // 原地换阶段：复用草稿更新（同步系列阶段 / 适用阶段，并把内容版本 +1）
    await this.recipeDesignerService.updateDraft(
      normalizedSlot.designDraftId,
      { scenario },
      input.access,
    );

    await this.prisma.orderRecipeDesign.update({
      where: { id: normalizedSlot.id },
      data: { stageWarning: comparison.warning },
    });

    return {
      designId: normalizedSlot.id,
      draftId: normalizedSlot.designDraftId,
      status:
        normalizedSlot.status === OrderRecipeDesignStatus.READY
          ? OrderRecipeDesignStatus.EDITING
          : normalizedSlot.status,
      scenario,
      lifeStage,
      stageWarning: comparison.warning,
    };
  }

  /**
   * 移除一个尚未最终交付的槽位。
   *
   *  · 只允许 EDITING / READY；
   *  · DELIVERED 不能移除；
   *  · 级联清理：槽位 → 暂存私密食谱 → 设计草稿 → 设计系列。
   */
  async removeSlot(
    orderId: string,
    designId: string,
    operatorId: string,
  ): Promise<void> {
    const order = await this.resolveOrder(orderId);
    this.assertOrderAllowsDesign(order);

    const slot = await this.prisma.orderRecipeDesign.findUnique({
      where: { id: designId },
      select: {
        id: true,
        orderId: true,
        seriesId: true,
        designDraftId: true,
        recipeId: true,
        status: true,
      },
    });
    const normalizedSlot = this.assertSlotBelongsToOrder(slot, order.id);

    if (normalizedSlot.status === OrderRecipeDesignStatus.DELIVERED) {
      throw new BadRequestException('该份食谱已交付，不能移除');
    }
    if (normalizedSlot.status === OrderRecipeDesignStatus.REMOVED) {
      throw new NotFoundException('待提交食谱不存在');
    }

    await this.prisma.$transaction(async (tx) => {
      // 先删槽位，解开 recipe / draft / series 的引用
      await tx.orderRecipeDesign.delete({ where: { id: normalizedSlot.id } });

      if (normalizedSlot.recipeId) {
        // 只删本草稿生成的暂存私密食谱，避免误删正式交付产物
        await tx.recipe.deleteMany({
          where: {
            id: normalizedSlot.recipeId,
            sourceDesignRecipeId: normalizedSlot.designDraftId,
          },
        });
      }

      await tx.designRecipeItem.deleteMany({
        where: { designRecipeId: normalizedSlot.designDraftId },
      });
      await tx.designRecipe.deleteMany({
        where: { id: normalizedSlot.designDraftId },
      });
      await tx.recipeSeries.deleteMany({
        where: { id: normalizedSlot.seriesId },
      });
    });

    // operatorId 目前只用于路由审计（现有槽位表无「移除人」列），
    // 保留参数是为了将来补审计字段时不改接口。
    void operatorId;
  }

  private async resolveOrder(orderId: string): Promise<OrderDesignContext> {
    const normalizedOrderId = orderId?.trim();
    if (!normalizedOrderId) {
      throw new BadRequestException('缺少订单号');
    }

    // 复用定制订单服务的「对外单号 / uuid」解析口径。
    const ref =
      await this.customRecipeService.resolveOrderRef(normalizedOrderId);
    const order = await this.prisma.customRecipeOrder.findUnique({
      where: { id: ref.id },
      select: {
        id: true,
        orderId: true,
        customerId: true,
        dogId: true,
        status: true,
        recipeQuantity: true,
        isSelfUse: true,
        dog: { select: { id: true, name: true } },
      },
    });

    if (!order) {
      throw new NotFoundException(`定制订单不存在: ${normalizedOrderId}`);
    }

    return order;
  }

  private assertOrderAllowsDesign(order: OrderDesignContext): void {
    if (DESIGNABLE_ORDER_STATUSES.has(order.status)) {
      return;
    }
    if (order.status === CustomRecipeStatus.CANCELLED) {
      throw new BadRequestException('订单已取消，不能再设计食谱');
    }
    if (
      order.status === CustomRecipeStatus.DELIVERED ||
      order.status === CustomRecipeStatus.COMPLETED
    ) {
      throw new BadRequestException('订单已交付，不能再设计食谱');
    }
    throw new BadRequestException('订单还未付款，付款成功后才能开始设计');
  }

  /** 待提交槽位（EDITING + READY）不超过本单份数。 */
  private async assertSlotCapacity(order: OrderDesignContext): Promise<void> {
    const counts = await this.loadSlotCounts(order.id);
    if (counts.ready >= order.recipeQuantity) {
      throw new BadRequestException(
        `本单共 ${order.recipeQuantity} 份，已全部就绪，等待管理员提交`,
      );
    }
    if (counts.active >= order.recipeQuantity) {
      throw new BadRequestException(
        `本单待提交仓库已满（共 ${order.recipeQuantity} 份），请先移除不需要的草稿`,
      );
    }
  }

  private async loadSlotCounts(
    customOrderId: string,
  ): Promise<{ active: number; ready: number }> {
    const [active, ready] = await Promise.all([
      this.prisma.orderRecipeDesign.count({
        where: {
          orderId: customOrderId,
          status: {
            in: [
              OrderRecipeDesignStatus.EDITING,
              OrderRecipeDesignStatus.READY,
            ],
          },
        },
      }),
      this.prisma.orderRecipeDesign.count({
        where: {
          orderId: customOrderId,
          status: OrderRecipeDesignStatus.READY,
        },
      }),
    ]);
    return { active, ready };
  }

  private assertSlotBelongsToOrder<T extends { orderId: string } | null>(
    slot: T,
    customOrderId: string,
  ): NonNullable<T> {
    if (!slot || slot.orderId !== customOrderId) {
      throw new NotFoundException('待提交食谱不存在');
    }
    return slot as NonNullable<T>;
  }
}
