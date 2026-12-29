/**
 * 后台代客下单 Application Service（2026-10-21 · 代客定制食谱订单 Task 3）
 *
 * ## 它解决什么
 *
 * 老板/客服会替微信里、到店的顾客下定制食谱单，钱是**线下**收的
 * （微信/支付宝转账、现金）。这类单不能走顾客自助下单入口：
 *   · 真实顾客可能没有小程序账号（`User.isGuest=true` 的代客客户）；
 *   · 已收的钱不是微信支付，不能记成 `WECHAT_ONLINE`，否则退款会走错通道；
 *   · 实际收到的钱可能和系统报价不同（抹零、老客户优惠），必须留原因。
 *
 * ## 一条铁律：不新建第二套订单
 *
 * 代客单仍然是 `CustomRecipeOrder`：报价用 `CustomRecipePricingService.quote`，
 * 排期/落库复用 `CustomRecipeService.createOrderAtNextAvailableSlot`（与顾客
 * 自助单同一套容量、假期、份数、并发抢占逻辑）。本服务只负责三件事：
 *
 *   1. **归属校验**：顾客存在、狗属于该顾客；
 *   2. **收款口径**：应付=服务端报价，实收另存；不一致必须有原因；
 *   3. **来源留痕**：orderSource=ASSISTED、createdByStaffId、assistedForGuest。
 *
 * ## 绝不调用微信支付/退款
 *
 * 本服务不注入 `WechatPaymentService` / `WechatService`：线下收款只是登记。
 * 线下单的退款分流由 Task 5 在后台控制器按 `paymentChannel` 处理，
 * 本服务不产生任何微信支付单、也不发起退款。
 */

import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import {
  AllergyAnswerStatus,
  CustomRecipeOrderSource,
  CustomRecipeStatus,
  TargetGoal,
} from '@prisma/client';
import { PrismaService } from '../../infrastructure/prisma.service';
import {
  CustomRecipeConfigService,
  MAX_MULTI_RECIPE_QUANTITY,
  type CustomRecipeConfigDto,
} from './custom-recipe-config.service';
import { CustomRecipePricingService } from './custom-recipe-pricing.service';
import { CustomRecipeService } from './custom-recipe.service';

/** 代客单可登记的线下收款渠道（不含 WECHAT_ONLINE） */
export const ASSISTED_PAYMENT_CHANNELS = [
  'OFFLINE_WECHAT',
  'OFFLINE_ALIPAY',
  'OTHER',
] as const;

export type AssistedPaymentChannel = (typeof ASSISTED_PAYMENT_CHANNELS)[number];

/**
 * 赠送原因（2026-10-30）。
 *
 * 固定成四个 code 而不是让员工自由写一段话：赠送是常规动作，
 * 「这个月送了几份、为什么送」必须能按原因筛出来。
 * `OTHER` 必须补一句说明，避免报表里只剩一堆「其他」。
 */
export const ASSISTED_GIFT_REASONS = [
  'REPEAT_CUSTOMER',
  'AFTERSALE_COMPENSATION',
  'FRIEND_SERVICE',
  'OTHER',
] as const;

export type AssistedGiftReason = (typeof ASSISTED_GIFT_REASONS)[number];

/** 线下收款入参（对应请求体里的 `payment`） */
export interface AssistedOrderPaymentInput {
  /** 是否已收款：true 直接建 PAID 单，false 建待付款单 */
  collected: boolean;
  /**
   * 是否赠送单（0 元）。
   *
   * 赠送单没有这笔钱：`channel` / `amount` / `externalRef` 一律不生效，
   * 金额固定 0，原因由 `giftReason` 记录。
   */
  isGift?: boolean;
  /** 赠送原因 code；`isGift = true` 时必填 */
  giftReason?: AssistedGiftReason | string | null;
  /** 赠送补充说明；原因为 `OTHER` 时必填 */
  giftNote?: string | null;
  /** 线下收款渠道；赠送单可为空 */
  channel?: AssistedPaymentChannel | string | null;
  /** 实际收到的金额（元）；赠送单可为空 */
  amount?: number | null;
  /** 线下微信/支付宝流水号或备注；可选 */
  externalRef?: string | null;
  /** 实收与系统报价不一致时的原因（管理员必填） */
  overrideReason?: string | null;
}

/** 后台代客下单入参（对应 POST /admin/custom-recipe/orders/assisted） */
export interface CreateAssistedOrderInput {
  customerId: string;
  dogId: string;
  targetGoal: TargetGoal;
  recipeQuantity: number;
  requestedProteinCodes?: string[] | null;
  allergies?: string[] | null;
  allergyText?: string | null;
  allergyStatus: AllergyAnswerStatus;
  currentFoodMain?: string | null;
  currentFoodOther?: string | null;
  changeReasons?: string[] | null;
  stomachConditions?: string[] | null;
  additionalNotes?: string | null;
  /** 本单过敏报告草稿（付款成功后由健康档案同步转成正式报告） */
  allergyReportDrafts?: unknown[] | null;
  /** COS key，优先于 URL 落库 */
  attachmentKeys?: string[] | null;
  attachmentUrls?: string[] | null;
  payment: AssistedOrderPaymentInput;
  /** 是否付款后写狗狗档案；默认 true，与自助单一致 */
  syncToHealthProfile?: boolean;
}

/** 下单结果摘要（后台页面只需要这些） */
export interface AssistedOrderResult {
  id: string;
  orderId: string;
  status: CustomRecipeStatus;
  amount: number;
  actualPaidAmount: number | null;
  paymentChannel: string | null;
  recipeQuantity: number;
  assistedForGuest: boolean;
  /** 是否赠送单（0 元） */
  isGift?: boolean;
  /** 赠送原因 code（仅赠送单有值） */
  giftReason?: string | null;
  /** 付款后档案同步结果；失败不影响订单已付款 */
  healthSync: { synced: boolean; reason?: string };
}

/**
 * 上次定制需求快照（只读回放，不含份数/主蛋白的校正）。
 *
 * 字段名与表单一一对应，页面拿到后按当前配置裁剪（份数上限、
 * 主蛋白数量必须等于份数）再填入表单。
 */
export interface AssistedLastIntake {
  /** 业务编号（CR 开头），提示条上给员工核对用 */
  orderId: string;
  /** 那一单的创建时间（ISO） */
  orderCreatedAt: string;
  targetGoal: string;
  recipeQuantity: number;
  requestedProteinCodes: string[];
  allergyStatus: string;
  allergyText: string | null;
  /**
   * 结构化过敏原（2026-11-17）。
   *
   * 顾客自助下单只要档案里有过敏记录/扫出过敏原，订单就只存这个数组、
   * `allergyText` 为 null（见 custom-recipe.service 的"订单只保留一份快照"）。
   * 只回放文本的话，最常见的"有过敏的回头狗"带入后文本是空的，
   * 员工必须先手打一遍才能提交 —— 等于这个功能对它没生效。
   */
  allergies: string[];
  currentFoodMain: string | null;
  currentFoodOther: string | null;
  changeReasons: string[];
  stomachConditions: string[];
  additionalNotes: string | null;
}

/** 金额统一舍入到分（与报价服务同一口径） */
function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

@Injectable()
export class AssistedOrderService {
  private readonly logger = new Logger(AssistedOrderService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly configService: CustomRecipeConfigService,
    /** 金额的唯一来源：禁止前端/控制器自行算价 */
    private readonly pricingService: CustomRecipePricingService,
    /**
     * 复用自助单的排期/落库入口。
     *
     * 代客单与自助单必须共用同一套容量与日期逻辑（`createOrderAtNextAvailableSlot`），
     * 不允许在这里再写一遍循环 —— 两边一旦分叉就会超卖或排错交期。
     */
    private readonly customRecipeService: CustomRecipeService,
  ) {}

  /**
   * 创建一笔代客定制订单。
   *
   * @param input 后台表单
   * @param operatorId 当前操作人（后台 user.id），写进 createdByStaffId 留痕
   */
  async create(
    input: CreateAssistedOrderInput,
    operatorId: string,
  ): Promise<AssistedOrderResult> {
    const staffId = this.normalizeOptional(operatorId);
    if (!staffId) {
      // 没有操作人就没有留痕，对账时说不清是谁收的钱 —— 宁可拒绝
      throw new BadRequestException('缺少操作人信息，无法代客下单');
    }

    const customerId = this.normalizeOptional(input?.customerId);
    if (!customerId) {
      throw new BadRequestException('请选择顾客');
    }

    const dogId = this.normalizeOptional(input?.dogId);
    if (!dogId) {
      throw new BadRequestException('请选择狗狗');
    }

    // 1) 顾客必须存在（有账号顾客或 isGuest 代客客户都可以）
    const customer = await this.prisma.user.findUnique({
      where: { id: customerId },
      select: { id: true, isGuest: true },
    });

    if (!customer) {
      throw new NotFoundException('顾客不存在');
    }

    // 2) 狗必须属于这位顾客 —— 否则会把 A 的狗写进 B 的订单/档案
    const dog = await this.prisma.dog.findUnique({
      where: { id: dogId },
      select: { id: true, ownerId: true },
    });

    if (!dog || dog.ownerId !== customerId) {
      throw new BadRequestException('狗狗不存在或不属于该顾客');
    }

    // 3) 报价与排期必须来自**同一份配置快照**
    const config = await this.configService.getConfig();

    const recipeQuantity = this.resolveQuantity(input?.recipeQuantity, config);

    /**
     * 多份开关与自助单同口径：关闭时只能下 1 份。
     *
     * 代客入口是员工用的，但开关属于产品配置 —— 不能因为走后台就绕过。
     */
    if (recipeQuantity > 1 && config.multiRecipeEnabled !== true) {
      throw new BadRequestException('多份购买暂未开放，请选择 1 份');
    }

    this.assertIntake(input);

    /**
     * 先把数组类回答归一化/校验完，再进排期事务。
     *
     * 不能等到事务里才校验：那时名额已经被抢，靠事务回滚虽然也能还原，
     * 但一次坏输入会白白占用/竞争一次排期。
     */
    const allergies = this.resolveStringArray(input.allergies, '过敏食物');
    const changeReasons = this.resolveStringArray(
      input.changeReasons,
      '定制原因',
    );
    const stomachConditions = this.resolveStringArray(
      input.stomachConditions,
      '肠胃情况',
    );
    const attachmentKeys = this.resolveStringArray(
      input.attachmentKeys,
      '附件',
    );
    const attachmentUrls = this.resolveStringArray(
      input.attachmentUrls,
      '附件',
    );

    // 肉类偏好复用自助单校验：不选=营养师搭配，选了必须等于份数且不重复
    const requestedProteinCodes =
      this.customRecipeService.resolveRequestedProteinCodes(
        input.requestedProteinCodes,
        recipeQuantity,
      );

    const quote = this.pricingService.quote(recipeQuantity, config);

    // 4) 收款口径：应付取报价，实收另算（允许 0 元赠送）；不一致必须有原因
    const payment = this.resolvePayment(input?.payment, quote.payableAmount);

    const collectedAt = payment.collected ? new Date() : null;

    const normalizedAllergyText =
      input.allergyStatus === 'NO_ALLERGY'
        ? null
        : this.normalizeOptional(input.allergyText);
    const effectiveAllergies =
      input.allergyStatus === 'NO_ALLERGY'
        ? []
        : normalizedAllergyText
          ? []
          : allergies;

    // 5) 排期 + 落库（与自助单共用；按份数占名额）
    const order = await this.customRecipeService.createOrderAtNextAvailableSlot(
      recipeQuantity,
      config,
      () => ({
        customerId,
        dogId,
        targetGoal: input.targetGoal,
        /**
         * 代客单目前不单独收「需要健康管理」勾选：
         * 目标是顾客定的，勾选与否不影响报价/排期。
         */
        needsHealthManagement: false,
        // 与自助单一致（P0-1 修复）：有最新编辑的 allergyText 时以文本为唯一快照，不被旧数组清空
        allergies: effectiveAllergies,
        allergyText: normalizedAllergyText,
        allergyStatus: input.allergyStatus,
        // 代客单没有顾客端幂等键；同一顾客重复下单由人工判断
        clientRequestId: null,
        allergyReportDrafts:
          input.allergyStatus === 'NO_ALLERGY'
            ? []
            : Array.isArray(input.allergyReportDrafts)
              ? input.allergyReportDrafts
              : [],
        medicalConditions: [],
        additionalNotes: this.normalizeOptional(input.additionalNotes),
        currentFoodMain: this.normalizeOptional(input.currentFoodMain),
        currentFoodOther: this.normalizeOptional(input.currentFoodOther),
        changeReasons,
        changeReasonOther: null,
        stomachConditions,
        stomachOther: null,
        preferredIngredients: [],
        dislikedIngredients: [],
        // 与自助单一致：优先存 COS key，避免媒体代理 URL 过期后读不到附件
        attachments:
          attachmentKeys.length > 0 ? attachmentKeys : attachmentUrls,
        /**
         * 价格快照永远是**服务端报价**；实际线下收款只在 amount/actualPaidAmount
         * 上体现，不能用实收覆盖 snapshot —— 否则报表会以为系统报价就是 500。
         */
        recipeQuantity,
        requestedProteinCodes,
        unitAmount: quote.unitAmount,
        originalAmount: quote.originalAmount,
        discountRate: quote.discountRate,
        discountAmount: quote.discountAmount,
        pricingSnapshot: {
          quantity: quote.quantity,
          unitAmount: quote.unitAmount,
          originalAmount: quote.originalAmount,
          discountRate: quote.discountRate,
          discountAmount: quote.discountAmount,
          payableAmount: quote.payableAmount,
        },
        /**
         * 已收款：订单金额 = 实际收到的钱（退款/对账以它为准）；
         * 未收款：仍是系统应付，实收字段留空，等后台确认收款时再写。
         *
         * 赠送单：实收固定 0，但**必须写 0 而不是留空** ——
         * 下游「0 元赠送单」的退款口径与取消文案都按 actualPaidAmount 判断。
         */
        amount: payment.collected ? payment.amount : quote.payableAmount,
        actualPaidAmount: payment.collected ? payment.amount : null,
        paymentChannel: payment.collected ? payment.channel : null,
        externalPaymentRef: payment.collected ? payment.externalRef : null,
        priceOverrideReason: payment.collected ? payment.overrideReason : null,
        /** 赠送单要能单独统计/筛选，不能靠「实收恰好 0」反推 */
        isGift: payment.isGift,
        giftReason: payment.giftReason,
        giftNote: payment.giftNote,
        paymentConfirmedAt: collectedAt,
        status: payment.collected
          ? CustomRecipeStatus.PAID
          : CustomRecipeStatus.PENDING_PAYMENT,
        orderSource: CustomRecipeOrderSource.ASSISTED,
        createdByStaffId: staffId,
        // 无账号代客客户：下游分享链接/客服流程据此识别
        assistedForGuest: customer.isGuest === true,
        syncToHealthProfile: input.syncToHealthProfile !== false,
      }),
    );

    /**
     * 付款后写狗狗档案：与后台「确认收款」同口径。
     *
     * 必须在订单事务**提交之后**再调：同步方法内部自己开事务/查订单，
     * 在外层事务里调用会看不到未提交的订单。失败不回滚订单（钱已经收了），
     * 只把原因带回后台，供页面提示或稍后重试。
     */
    let healthSync: { synced: boolean; reason?: string } = {
      synced: false,
      reason: '未收款，暂不写档案',
    };
    if (payment.collected) {
      try {
        healthSync =
          await this.customRecipeService.syncPaidOrderToHealthProfile(order.id);
      } catch (error: any) {
        healthSync = {
          synced: false,
          reason: error?.message || '档案同步失败，请稍后重试',
        };
        this.logger.error(
          `[AssistedOrder] 订单 ${order.id} 付款后档案同步失败: ${
            error?.message || error
          }`,
        );
      }
    }

    this.logger.log(
      `[AssistedOrder] 员工 ${staffId} 为顾客 ${customerId} 创建代客订单 ` +
        `${order.orderId}（${recipeQuantity} 份，${
          payment.isGift
            ? `赠送·${payment.giftReason}`
            : payment.collected
              ? '已收款'
              : '待收款'
        }）`,
    );

    return {
      id: order.id,
      orderId: order.orderId,
      status: order.status,
      amount: payment.collected ? payment.amount : quote.payableAmount,
      actualPaidAmount: payment.collected ? payment.amount : null,
      paymentChannel: payment.collected ? payment.channel : null,
      recipeQuantity,
      assistedForGuest: customer.isGuest === true,
      isGift: payment.isGift,
      giftReason: payment.giftReason,
      healthSync,
    };
  }

  /**
   * 份数校验：整数 1..后台当前上限（业务硬上限 5）。
   *
   * 报价服务也会再校验一次（它是金额的最终防线），这里先校验是为了在
   * 读报价之前就能给出「份数必须是 1~N 的整数」这种明确错误。
   */
  private resolveQuantity(raw: unknown, config: CustomRecipeConfigDto): number {
    const configuredMax = Number(config?.maxRecipeQuantity);
    const maxQuantity =
      Number.isInteger(configuredMax) &&
      configuredMax >= 1 &&
      configuredMax <= MAX_MULTI_RECIPE_QUANTITY
        ? configuredMax
        : MAX_MULTI_RECIPE_QUANTITY;

    if (
      typeof raw !== 'number' ||
      !Number.isInteger(raw) ||
      raw < 1 ||
      raw > maxQuantity
    ) {
      throw new BadRequestException(`份数必须是 1~${maxQuantity} 的整数`);
    }

    return raw;
  }

  /**
   * 需求问卷必填项（与顾客自助单同一套口径）。
   *
   * 员工代客填单时同样不能跳过：过敏回答、当前食物、定制原因直接决定
   * 设计器能不能安全出食谱；缺了就是一张信息不全的单。
   */
  private assertIntake(input: CreateAssistedOrderInput): void {
    if (
      !input?.allergyStatus ||
      input.allergyStatus === AllergyAnswerStatus.UNKNOWN
    ) {
      throw new BadRequestException('请先回答：狗狗是否对部分食物过敏');
    }

    const allergyText = this.normalizeOptional(input.allergyText);
    const allergies = this.resolveStringArray(input.allergies, '过敏食物');

    if (
      input.allergyStatus === AllergyAnswerStatus.HAS_ALLERGY &&
      !allergyText &&
      allergies.length === 0
    ) {
      throw new BadRequestException('请补充过敏食物');
    }

    if (
      input.allergyStatus === AllergyAnswerStatus.NO_ALLERGY &&
      (allergyText || allergies.length > 0)
    ) {
      throw new BadRequestException('回答“没有过敏”时请清空过敏食物');
    }

    const currentFoodMain = this.normalizeOptional(input.currentFoodMain);
    if (!currentFoodMain) {
      throw new BadRequestException('请补充现在主要喂什么');
    }

    if (
      currentFoodMain === 'OTHER' &&
      !this.normalizeOptional(input.currentFoodOther)
    ) {
      throw new BadRequestException('请补充现在主要喂什么的说明');
    }

    if (
      !Array.isArray(input.changeReasons) ||
      input.changeReasons.length === 0
    ) {
      throw new BadRequestException('请选择定制原因');
    }

    if (
      !input.targetGoal ||
      !Object.values(TargetGoal).includes(input.targetGoal)
    ) {
      throw new BadRequestException('请选择定制目标');
    }
  }

  /**
   * 收款信息校验 + 归一化。
   *
   * 关键规则（设计文档 4.3 / 老板口径）：
   *   · 代客只登记**线下**收款渠道，`WECHAT_ONLINE` 一律拒绝
   *     —— 否则退款会走微信原路退回，而微信里根本没有这笔支付；
   *   · 实收 ≠ 系统报价时，管理员**必须**写原因，否则对账/退款口径会错。
   */
  private resolvePayment(
    raw: AssistedOrderPaymentInput | undefined | null,
    payableAmount: number,
  ): {
    collected: boolean;
    isGift: boolean;
    giftReason: AssistedGiftReason | null;
    giftNote: string | null;
    channel: AssistedPaymentChannel | null;
    amount: number;
    externalRef: string | null;
    overrideReason: string | null;
  } {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      throw new BadRequestException('请填写收款信息');
    }

    if (typeof raw.collected !== 'boolean') {
      throw new BadRequestException('请确认是否已收款');
    }

    /**
     * 赠送单（2026-10-30）。
     *
     * 「赠送」必须走显式分支，不能再靠「实收填 0 + 写差异原因」：
     *  · 赠送单没有这笔钱 ⇒ 收款渠道/流水号一律不收，避免订单上留下假渠道；
     *  · 赠送单一定是已成交 ⇒ `collected` 必须是 true，否则会挂一张
     *    待付款的 0 元单，顾客侧永远等不到收款确认；
     *  · 原因是必填枚举，报表才能回答「这个月送了几份、为什么送」。
     */
    if (raw.isGift === true) {
      if (raw.collected !== true) {
        throw new BadRequestException('赠送单必须是已成交状态，不能选未收款');
      }

      const reason = this.normalizeOptional(raw.giftReason)?.toUpperCase();
      if (
        !reason ||
        !(ASSISTED_GIFT_REASONS as readonly string[]).includes(reason)
      ) {
        throw new BadRequestException('请选择赠送原因');
      }

      const giftNote = this.normalizeOptional(raw.giftNote);
      if (giftNote && giftNote.length > 200) {
        throw new BadRequestException('赠送补充说明不能超过 200 个字符');
      }
      if (reason === 'OTHER' && !giftNote) {
        throw new BadRequestException(
          '赠送原因选「其他」时必须补充说明',
        );
      }

      return {
        collected: true,
        isGift: true,
        giftReason: reason as AssistedGiftReason,
        giftNote,
        channel: null,
        amount: 0,
        externalRef: null,
        // 赠送的解释在 giftReason/giftNote 上，不塞进「改价原因」
        overrideReason: null,
      };
    }

    /**
     * 未收款单（2026-12-08）。
     *
     * 未收款时还没有真实收款发生，不要求也不落库线下渠道、实收金额、流水号或差异原因；
     * 订单按系统报价（payableAmount）进入待付款，等顾客实际付款后再由后台确认收款。
     */
    if (raw.collected === false) {
      return {
        collected: false,
        isGift: false,
        giftReason: null,
        giftNote: null,
        channel: null,
        amount: payableAmount,
        externalRef: null,
        overrideReason: null,
      };
    }

    const channel = this.normalizeOptional(raw.channel);
    if (
      !channel ||
      !(ASSISTED_PAYMENT_CHANNELS as readonly string[]).includes(channel)
    ) {
      throw new BadRequestException('收款渠道只能是线下微信、线下支付宝或其他');
    }

    if (typeof raw.amount !== 'number' || !Number.isFinite(raw.amount)) {
      throw new BadRequestException('实收金额必须是数字');
    }

    const amount = round2(raw.amount);
    if (amount < 0) {
      throw new BadRequestException('实收金额不能为负数');
    }

    const externalRef = this.normalizeOptional(raw.externalRef);
    if (externalRef && externalRef.length > 100) {
      throw new BadRequestException('线下流水号/备注不能超过 100 个字符');
    }

    const overrideReason = this.normalizeOptional(raw.overrideReason);
    if (overrideReason && overrideReason.length > 200) {
      throw new BadRequestException('实收金额差异原因不能超过 200 个字符');
    }

    // 金额精确到分：500 与 538.20 必然不等；538.2 与 538.20 相等
    if (amount !== payableAmount && !overrideReason) {
      throw new BadRequestException('实收金额与系统报价不一致时，必须填写原因');
    }

    return {
      collected: raw.collected,
      isGift: false,
      giftReason: null,
      giftNote: null,
      channel: channel as AssistedPaymentChannel,
      amount,
      externalRef,
      // 一致时即使填了原因也不落库：避免报表把「已按报价收款」标成改价
      overrideReason: amount === payableAmount ? null : overrideReason,
    };
  }

  /**
   * 这只狗上一次的定制需求（2026-11-16）。
   *
   * 同一只狗回头下单时，健康方向、过敏、现在喂什么、肠胃情况多数没变。
   * 此前页面每次都从空白开始，员工要么重问一遍、要么凭印象瞎填 ——
   * 营养师拿到的资料反而比顾客自己填的更差。
   *
   * 这里**只读回放** `custom_recipe_order` 里最近一单的快照：
   *   · 不新开"狗狗需求档案"表 —— 订单本身就是最可信的历史；
   *   · 不回写任何订单/档案；
   *   · 已关单（CANCELLED）不当模板，避免把作废单的答案带出来；
   *   · 有没有历史由调用方判断（intake=null 表示第一次下单）。
   *
   * 份数/主蛋白的冲突（比如上次 3 种蛋白、这次只能买 1 份）
   * 由**页面**按当前配置校正，后端不替页面做业务裁剪。
   */
  async getLastIntake(
    rawDogId: string,
  ): Promise<{ intake: AssistedLastIntake | null }> {
    const dogId = this.normalizeOptional(rawDogId);
    if (!dogId) {
      throw new BadRequestException('请选择狗狗');
    }

    // 狗不存在时明确报错：静默返回 null 会让页面以为"这只狗没填过"
    const dog = await this.prisma.dog.findUnique({
      where: { id: dogId },
      select: { id: true },
    });
    if (!dog) {
      throw new NotFoundException('爱犬不存在');
    }

    const last = await this.prisma.customRecipeOrder.findFirst({
      where: {
        dogId,
        status: { not: CustomRecipeStatus.CANCELLED },
      },
      orderBy: { createdAt: 'desc' },
      select: {
        orderId: true,
        createdAt: true,
        targetGoal: true,
        recipeQuantity: true,
        requestedProteinCodes: true,
        allergyStatus: true,
        allergyText: true,
        allergies: true,
        currentFoodMain: true,
        currentFoodOther: true,
        changeReasons: true,
        stomachConditions: true,
        additionalNotes: true,
      },
    });

    if (!last) {
      return { intake: null };
    }

    return {
      intake: {
        orderId: last.orderId,
        orderCreatedAt: last.createdAt.toISOString(),
        targetGoal: last.targetGoal,
        recipeQuantity: last.recipeQuantity,
        requestedProteinCodes: last.requestedProteinCodes ?? [],
        allergyStatus: last.allergyStatus,
        allergyText: last.allergyText ?? null,
        allergies: last.allergies ?? [],
        currentFoodMain: last.currentFoodMain ?? null,
        currentFoodOther: last.currentFoodOther ?? null,
        changeReasons: last.changeReasons ?? [],
        stomachConditions: last.stomachConditions ?? [],
        additionalNotes: last.additionalNotes ?? null,
      },
    };
  }

  /** 字符串数组归一化：非数组 → 空；数组内非字符串/空串直接报错 */
  private resolveStringArray(raw: unknown, label: string): string[] {
    if (raw === undefined || raw === null) {
      return [];
    }

    if (!Array.isArray(raw)) {
      throw new BadRequestException(`${label}必须是数组`);
    }

    return raw.map((item) => {
      if (typeof item !== 'string' || !item.trim()) {
        throw new BadRequestException(`${label}不能为空`);
      }
      return item.trim();
    });
  }

  /** 字符串去空格；非字符串/空串 → null */
  private normalizeOptional(value: unknown): string | null {
    if (typeof value !== 'string') {
      return null;
    }
    const trimmed = value.trim();
    return trimmed === '' ? null : trimmed;
  }
}
