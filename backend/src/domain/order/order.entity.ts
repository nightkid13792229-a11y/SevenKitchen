/**
 * Order Entity
 * Aggregate root for Order domain
 */

import { OrderStatus, OrderType, AftersaleType } from '../index';
import { OrderItem } from './order-item.entity';
import { InvalidStateTransitionError, ValidationError } from '../common/errors';
import { PricingBreakdownSnapshot } from './pricing-breakdown-snapshot';
import { TimezoneUtil } from '../../utils/timezone.util';

export interface ShippingAddressSnapshot {
  id: string;
  recipientName: string;
  phone: string;
  region: {
    province: string;
    city: string;
    district?: string;
  };
  detail: string;
}

export class Order {
  private skipValidation?: boolean;

  /** 承诺/预计发货日（全现货试吃装 18:00 前/后锁定的今日或明日；缺货排产单同步写入 prodDate+1） */
  public promisedShippingDate: Date | null = null;

  constructor(
    public readonly id: string,
    public readonly customerId: string,
    public status: OrderStatus,
    public readonly type: OrderType,
    public readonly createdAt: Date,
    public targetProductionDate: Date | null,
    public originalTargetProductionDate: Date | null,
    public amountProduct: number,
    public amountShipping: number,
    public amountTotal: number,
    public readonly items: OrderItem[],
    // Legacy field for backward compatibility (computed from amountTotal)
    public totalAmount?: number,
    // Phase 7.1: Pricing breakdown snapshot (immutable, set at order creation)
    public readonly pricingBreakdownSnapshot?: PricingBreakdownSnapshot,
    // Cross-domain references
    public readonly dogId?: string,
    public readonly addressId?: string,
    // 🔧 添加：关联对象（用于生产管理页面显示狗狗名称和收货人信息）
    public readonly dog?: {
      id: string;
      name: string;
    },
    public readonly address?: {
      id: string;
      recipientName: string;
      phone: string;
      region: {
        province: string;
        city: string;
        district?: string;
      };
      detail: string;
    },
    // Phase 8.14: Shipping tracking fields
    public trackingNumber?: string | null,
    public carrierCode?: string | null,
    public shippedAt?: Date | null,
    // Phase 8.15: Order completion
    public completedAt?: Date | null,
    // Phase 8.16: Order cancellation
    public cancelledAt?: Date | null,
    public cancellationReason?: string | null,
    public cancelledBy?: 'customer' | 'admin' | 'system' | null,
    // Phase 8.17: Payment transaction tracking
    public paymentMethod?: string | null,
    public transactionId?: string | null,
    public paidAt?: Date | null,
    public paymentStatus?: 'PENDING' | 'SUCCESS' | 'FAILED' | null,
    // Phase 9.1: Freezing and Aftersale fields
    public aftersaleType?: AftersaleType | null,
    public freezingSince?: Date | null,
    public aftersaleSince?: Date | null,
    public aftersaleReason?: string | null,
    public aftersalePhotos?: string[],
    skipValidation?: boolean, // Internal: skip validation for admin updates
    public adminRemark: string | null = null,
    public shippingAddressSnapshot: ShippingAddressSnapshot | null = null,
    public orderNo: string | null = null,
    /**
     * 本单是"某张订单的重做"时，指向原单 id；正常订单为 null。
     * 与 remakeOrder（原单反向指向重做单）构成一对自关联。
     */
    public remakeFromOrderId: string | null = null,
    /**
     * 本单是"某张现货订单的免费补发"时，指向原单 id；正常订单为 null。
     *
     * 与 remakeFromOrderId 的区别：重做单要走采购→排产→生产，
     * 补发单是现货，直接从成品库存取货，只需要一张 0 元订单承载发货流程。
     */
    public reshipFromOrderId: string | null = null,
    /**
     * 无需发货（2026-10-31）：自用/内部订单不邮寄。
     * 发货时选「无需发货」→ 直接结案，没有快递单号与实际运费。
     */
    public noShippingRequired = false,
  ) {
    // Compute totalAmount from amountTotal if not provided
    if (this.totalAmount === undefined) {
      this.totalAmount = this.amountTotal;
    }
    this.skipValidation = skipValidation;
    if (!skipValidation) {
      this.validateInvariants();
    }
  }

  /**
   * 线下代客单收款账户（2026-11-19）。
   *
   * 只有线下收款才存这个字段；线上支付的钱固定进微信商户号，
   * 读侧按 `MERCHANT` 推导（见 `FINANCE_INCOME_ACCOUNT`）。
   * 不放进构造参数：历史调用点都是按位置传参，新增位置参数会错位。
   */
  public payerAccount: string | null = null;

  /**
   * 管理员内部自用单（2026-12-15）：0 元已付款、免发货、制作完工/入急冻自动结案。
   * 不放进构造参数：历史调用点按位置传参，新增位置参数会错位。
   */
  public isSelfUse = false;

  /**
   * 需要低温慢煮工序（2026-12-26）：默认继承顾客档案配置，管理员可按单覆写。
   * 不放进构造参数：历史调用点按位置传参，新增位置参数会错位。
   */
  public requiresSousVide = false;

  /**
   * Create Order entity from database data without validation
   * Used when loading orders that may have been manually adjusted (e.g., admin amount changes)
   */
  static fromPrismaData(data: any, items: OrderItem[] = []): Order {
    const order = new Order(
      data.id,
      data.customerId,
      data.status,
      data.type,
      data.createdAt,
      data.targetProductionDate,
      data.originalTargetProductionDate,
      Number(data.amountProduct),
      Number(data.amountShipping),
      Number(data.amountTotal),
      items,
      Number(data.totalAmount ?? data.amountTotal),
      data.pricingBreakdownSnapshot,
      data.dogId || undefined,
      data.addressId || undefined,
      undefined, // dog
      undefined, // address
      data.trackingNumber,
      data.carrierCode,
      data.shippedAt,
      data.completedAt,
      data.cancelledAt,
      data.cancellationReason,
      data.cancelledBy,
      data.paymentMethod,
      data.transactionId,
      data.paidAt,
      data.paymentStatus,
      data.aftersaleType,
      data.freezingSince,
      data.aftersaleSince,
      data.aftersaleReason,
      data.aftersalePhotos,
      true, // skip validation
      data.adminRemark ?? null,
      data.shippingAddressSnapshot ?? null,
      data.orderNo ?? null,
      data.remakeFromOrderId ?? null,
      data.reshipFromOrderId ?? null,
      Boolean(data.noShippingRequired),
    );
    order.payerAccount = data.payerAccount ?? null;
    order.isSelfUse = Boolean(data.isSelfUse);
    order.requiresSousVide = Boolean(data.requiresSousVide);
    order.aftersaleOrderItemIds = Array.isArray(data.aftersaleOrderItemIds)
      ? data.aftersaleOrderItemIds
      : [];
    order.remakeSourceOrderItemIds = Array.isArray(data.remakeSourceOrderItemIds)
      ? data.remakeSourceOrderItemIds
      : [];
    return order;
  }

  /**
   * Validate domain invariants
   */
  private validateInvariants(): void {
    if (this.items.length === 0) {
      throw new ValidationError('Order must have at least one item');
    }

    if (this.amountProduct < 0) {
      throw new ValidationError(
        `Product amount must be non-negative, got: ${this.amountProduct}`,
      );
    }

    if (this.amountShipping < 0) {
      throw new ValidationError(
        `Shipping amount must be non-negative, got: ${this.amountShipping}`,
      );
    }

    if (this.amountTotal < 0) {
      throw new ValidationError(
        `Total amount must be non-negative, got: ${this.amountTotal}`,
      );
    }

    // Validate that amountTotal = amountProduct + amountShipping (with small tolerance for rounding)
    const expectedTotal = this.amountProduct + this.amountShipping;
    if (Math.abs(this.amountTotal - expectedTotal) > 0.01) {
      throw new ValidationError(
        `Total amount (${this.amountTotal}) must equal product (${this.amountProduct}) + shipping (${this.amountShipping})`,
      );
    }
  }

  /**
   * Check if order can be modified
   * Based on Doc 02: Only INIT and PENDING_PAYMENT can be modified
   */
  canBeModified(): boolean {
    return (
      this.status === OrderStatus.INIT ||
      this.status === OrderStatus.PENDING_PAYMENT
    );
  }

  /**
   * Transition order status
   * Implements state machine from Doc 02 Section 3.1
   */
  transitionTo(newStatus: OrderStatus): void {
    if (!this.canTransitionTo(newStatus)) {
      throw new InvalidStateTransitionError(
        `Cannot transition from ${this.status} to ${newStatus}`,
      );
    }

    this.status = newStatus;
  }

  /**
   * Check if transition is allowed
   * Phase 9: E-commerce Standard State Machine
   *
   * Standard Flow (aligned with JD.com, Meituan, Standard ERP):
   * INIT → PENDING_PAYMENT → PAID → PURCHASING → IN_PRODUCTION → FREEZING → SHIPPED → COMPLETED
   *
   * Cancellation Rules:
   * - Customer can cancel: INIT, PENDING_PAYMENT
   * - Admin can cancel: Any state except SHIPPED, COMPLETED, CANCELLED
   *
   * State Definitions:
   * - INIT: Order draft, not yet submitted
   * - PENDING_PAYMENT: Waiting for payment
   * - PAID: Payment confirmed, ready for purchasing
   * - PURCHASING: Purchase list generated, procuring ingredients
   * - IN_PRODUCTION: Being prepared, cooked, and packaged
   * - FREEZING: Production completed, freezing before shipment
   * - SHIPPED: Shipped with tracking (cannot be cancelled)
   * - COMPLETED: Completed (terminal state)
   * - CANCELLED: Cancelled (terminal state)
   * - AFTERSALE: After-sale request submitted
   */
  private canTransitionTo(newStatus: OrderStatus): boolean {
    const validTransitions: Record<OrderStatus, OrderStatus[]> = {
      [OrderStatus.INIT]: [OrderStatus.PENDING_PAYMENT, OrderStatus.CANCELLED],
      [OrderStatus.PENDING_PAYMENT]: [OrderStatus.PAID, OrderStatus.CANCELLED],
      [OrderStatus.PAID]: [
        OrderStatus.PURCHASING,
        OrderStatus.CANCELLED,
        OrderStatus.AFTERSALE,
      ],
      [OrderStatus.PURCHASING]: [
        OrderStatus.PAID,
        OrderStatus.IN_PRODUCTION,
        OrderStatus.AFTERSALE,
      ],
      // Allow IN_PRODUCTION → PURCHASING for batch deletion (undo production)
      [OrderStatus.IN_PRODUCTION]: [
        OrderStatus.PURCHASING,
        OrderStatus.FREEZING,
        OrderStatus.AFTERSALE,
      ],
      [OrderStatus.FREEZING]: [OrderStatus.SHIPPED, OrderStatus.AFTERSALE],
      [OrderStatus.SHIPPED]: [OrderStatus.COMPLETED, OrderStatus.AFTERSALE],
      [OrderStatus.COMPLETED]: [OrderStatus.AFTERSALE],
      [OrderStatus.AFTERSALE]: [
        OrderStatus.PAID,
        OrderStatus.PURCHASING,
        OrderStatus.IN_PRODUCTION,
        OrderStatus.FREEZING,
        OrderStatus.SHIPPED,
        OrderStatus.COMPLETED,
        OrderStatus.CANCELLED,
      ],
      [OrderStatus.CANCELLED]: [],
    };

    // 无需发货的自用单：普通鲜食急冻完成、试吃装已付款/急冻完成可直接结案，不经过 SHIPPED（2026-10-31 / 2027-01-01）
    if (
      this.noShippingRequired &&
      newStatus === OrderStatus.COMPLETED &&
      (this.status === OrderStatus.FREEZING ||
        (this.type === OrderType.TASTING_PACK &&
          this.status === OrderStatus.PAID))
    ) {
      return true;
    }

    const allowedNextStates = validTransitions[this.status] || [];
    if (allowedNextStates.includes(newStatus)) {
      return true;
    }

    // 试吃装：
    // 1) 全现货付款即可直接发货（PAID → SHIPPED）；
    // 2) 缺货自动排产单完工入库齐套后，可从 PURCHASING 直接跃迁到 FREEZING（待发货）；
    // 3) 公共 100g 试吃袋补库单非专属定制，未发货前全阶段（PURCHASING / IN_PRODUCTION / FREEZING）允许管理员取消。
    if (
      this.type === OrderType.TASTING_PACK &&
      ((this.status === OrderStatus.PAID && newStatus === OrderStatus.SHIPPED) ||
        (this.status === OrderStatus.PURCHASING &&
          newStatus === OrderStatus.FREEZING) ||
        (newStatus === OrderStatus.CANCELLED &&
          [
            OrderStatus.PURCHASING,
            OrderStatus.IN_PRODUCTION,
            OrderStatus.FREEZING,
          ].includes(this.status)))
    ) {
      return true;
    }

    return false;
  }

  /**
   * Add item to order
   * Only allowed when order is in INIT or PENDING_PAYMENT status
   */
  addItem(item: OrderItem): void {
    if (!this.canBeModified()) {
      throw new InvalidStateTransitionError(
        `Cannot add items to order in status: ${this.status}`,
      );
    }

    // TODO: Recalculate total amount
    this.items.push(item);
  }

  /**
   * Remove item from order
   * Only allowed when order is in INIT or PENDING_PAYMENT status
   */
  removeItem(itemId: string): void {
    if (!this.canBeModified()) {
      throw new InvalidStateTransitionError(
        `Cannot remove items from order in status: ${this.status}`,
      );
    }

    const index = this.items.findIndex((item) => item.id === itemId);
    if (index === -1) {
      throw new ValidationError(`Item ${itemId} not found in order`);
    }

    this.items.splice(index, 1);
    // TODO: Recalculate total amount
  }

  /**
   * Check if order snapshots are immutable
   * Phase 9: Snapshots become immutable once order is PAID or beyond
   * Based on Doc 02/03: Immutable after payment confirmation
   */
  areSnapshotsImmutable(): boolean {
    return (
      this.status === OrderStatus.PAID ||
      this.status === OrderStatus.IN_PRODUCTION ||
      this.status === OrderStatus.SHIPPED ||
      this.status === OrderStatus.COMPLETED
    );
  }

  /**
   * Mark order as shipped with tracking information
   * Shipping fulfillment happens after production has completed and the order
   * has entered FREEZING.
   * @param trackingNumber Shipping tracking number
   * @param carrierCode Shipping carrier code (e.g., "SF", "YTO", "ZTO")
   */
  markAsShipped(trackingNumber: string, carrierCode: string): void {
    // 鲜食必须等急冻完成；试吃装是现货，付款即可发货
    const shippableStatuses =
      this.type === OrderType.TASTING_PACK
        ? [OrderStatus.PAID, OrderStatus.FREEZING]
        : [OrderStatus.FREEZING];

    if (!shippableStatuses.includes(this.status)) {
      throw new InvalidStateTransitionError(
        `Cannot mark order as shipped from status: ${this.status}. Order must be in ${shippableStatuses.join(' or ')} status.`,
      );
    }

    if (!trackingNumber || !trackingNumber.trim()) {
      throw new ValidationError('Tracking number is required');
    }

    if (!carrierCode || !carrierCode.trim()) {
      throw new ValidationError('Carrier code is required');
    }

    this.trackingNumber = trackingNumber.trim();
    this.carrierCode = carrierCode.trim();
    this.shippedAt = new Date();
    this.transitionTo(OrderStatus.SHIPPED);
  }

  /**
   * 无需发货：自用/内部订单不邮寄（2026-10-31）。
   *
   * 不产生快递单号、不记录实际运费、**不触发顾客发货通知**，
   * 直接从「急冻完成」结案。不走 markAsShipped 是因为那会要求单号和承运商。
   */
  markAsNoShippingRequired(): void {
    const allowed =
      this.type === OrderType.TASTING_PACK
        ? [OrderStatus.PAID, OrderStatus.FREEZING]
        : [OrderStatus.FREEZING];

    if (!allowed.includes(this.status)) {
      throw new InvalidStateTransitionError(
        `Cannot mark order as no-shipping-required from status: ${this.status}`,
      );
    }

    this.noShippingRequired = true;
    this.completedAt = new Date();
    this.transitionTo(OrderStatus.COMPLETED);
  }

  /**
   * Mark order as completed
   * Phase 8.15: Order Completion & Delivery Closure MVP
   * Allowed only when order.status === SHIPPED
   */
  markAsCompleted(): void {
    if (this.status !== OrderStatus.SHIPPED) {
      throw new InvalidStateTransitionError(
        `Cannot mark order as completed from status: ${this.status}. Order must be in SHIPPED status.`,
      );
    }

    this.completedAt = new Date();
    this.transitionTo(OrderStatus.COMPLETED);
  }

  /**
   * 售后派生单（重做单 / 补发单）送达后，把原单结案。
   *
   * 为什么不能复用 markAsCompleted：原单在售后期间不会再走
   * "SHIPPED → 收货"这条链路 —— 它的履约闭环已经由派生单承载
   * （重做单重新做一份、补发单从现货再寄一份），
   * 所以这里必须允许 AFTERSALE → COMPLETED 直接收口。
   * 否则原单会永远停在"售后中"，顾客的订单列表里一直挂着一张处理不完的单。
   *
   * 幂等：已经 COMPLETED 时直接返回，重复调用不会出错。
   */
  markAftersaleSettled(): void {
    if (this.status === OrderStatus.COMPLETED) return;
    if (this.status !== OrderStatus.AFTERSALE) {
      throw new InvalidStateTransitionError(
        `Cannot settle aftersale order from status: ${this.status}. Order must be in AFTERSALE status.`,
      );
    }

    this.aftersaleType = AftersaleType.RESOLVED;
    if (!this.completedAt) {
      this.completedAt = new Date();
    }
    this.transitionTo(OrderStatus.COMPLETED);
  }

  /**
   * Cancel order
   * Phase 8.16: Order Cancellation Workflow
   * @param reason Cancellation reason
   * @param cancelledBy Who cancelled the order: "customer" | "admin" | "system"
   * @throws InvalidStateTransitionError if order cannot be cancelled from current status
   * @throws ValidationError if order is already cancelled
   */
  cancelOrder(
    reason: string,
    cancelledBy: 'customer' | 'admin' | 'system',
  ): void {
    // Idempotency: if already cancelled, reject clearly
    if (this.status === OrderStatus.CANCELLED) {
      throw new ValidationError('Order is already cancelled');
    }

    // Validate cancellation permissions based on who is cancelling
    if (cancelledBy === 'customer') {
      // Customer can only cancel INIT or PENDING_PAYMENT
      if (
        this.status !== OrderStatus.INIT &&
        this.status !== OrderStatus.PENDING_PAYMENT
      ) {
        throw new InvalidStateTransitionError(
          `Customer cannot cancel order in status: ${this.status}. Only INIT or PENDING_PAYMENT orders can be cancelled by customer.`,
        );
      }
    } else {
      // 统一订单状态机（2026-12-15 / 2027-01-01）：
      // - 普通鲜食进入采购/生产/急冻/已发货/已完成一律锁死禁止直接取消；
      // - 试吃装制作的是 40 袋公共库存，未发货前（含 PURCHASING/IN_PRODUCTION/FREEZING）允许管理员取消并联动退款，SHIPPED 起锁死。
      const allowTastingPreShipCancel =
        this.type === OrderType.TASTING_PACK &&
        [
          OrderStatus.PURCHASING,
          OrderStatus.IN_PRODUCTION,
          OrderStatus.FREEZING,
        ].includes(this.status);
      if (
        this.status !== OrderStatus.INIT &&
        this.status !== OrderStatus.PENDING_PAYMENT &&
        this.status !== OrderStatus.PAID &&
        this.status !== OrderStatus.AFTERSALE &&
        !allowTastingPreShipCancel
      ) {
        throw new InvalidStateTransitionError(
          `Admin/system cannot cancel order in status: ${this.status}. Orders in PURCHASING, IN_PRODUCTION, FREEZING, SHIPPED, or COMPLETED cannot be cancelled directly.`,
        );
      }
    }

    // Validate reason is provided
    if (!reason || !reason.trim()) {
      throw new ValidationError('Cancellation reason is required');
    }

    // Set cancellation fields
    this.cancelledAt = new Date();
    this.cancellationReason = reason.trim();
    this.cancelledBy = cancelledBy;

    // Transition to CANCELLED status
    this.transitionTo(OrderStatus.CANCELLED);
  }

  /**
   * Record payment transaction
   * Phase 8.17: Payment Transaction Tracking
   * @param paymentMethod Payment method (e.g., "WECHAT", "ALIPAY")
   * @param transactionId Transaction ID (generated or from payment gateway)
   * @throws ValidationError if paymentStatus is not SUCCESS but paidAt/transactionId are set
   */
  recordPayment(paymentMethod: string, transactionId: string): void {
    if (this.status !== OrderStatus.PENDING_PAYMENT) {
      throw new InvalidStateTransitionError(
        `Cannot record payment for order in status: ${this.status}. Order must be in PENDING_PAYMENT status.`,
      );
    }

    // Check if order is already cancelled (race condition prevention)
    if (this.cancelledAt) {
      const reason = this.cancellationReason || 'N/A';
      throw new InvalidStateTransitionError(
        `Cannot record payment for cancelled order. Order was cancelled at ${this.cancelledAt.toISOString()}. Reason: ${reason}`,
      );
    }

    if (!paymentMethod || !paymentMethod.trim()) {
      throw new ValidationError('Payment method is required');
    }

    if (!transactionId || !transactionId.trim()) {
      throw new ValidationError('Transaction ID is required');
    }

    // Set payment tracking fields
    this.paymentMethod = paymentMethod.trim();
    this.transactionId = transactionId.trim();
    this.paidAt = new Date();
    this.paymentStatus = 'SUCCESS';

    // Transition to PAID status
    this.transitionTo(OrderStatus.PAID);
  }

  /**
   * Mark order as freezing (急冻中待发货)
   * Phase 9.1: Freezing status after production photos uploaded
   * @throws InvalidStateTransitionError if order is not in IN_PRODUCTION status
   */
  markAsFreezing(): void {
    if (this.status !== OrderStatus.IN_PRODUCTION) {
      throw new InvalidStateTransitionError(
        `Cannot mark order as freezing from status: ${this.status}. Order must be in IN_PRODUCTION status.`,
      );
    }

    this.freezingSince = new Date();
    this.transitionTo(OrderStatus.FREEZING);
  }

  /** 局部售后勾选的问题食谱明细 ID 列表（空数组表示整单） */
  public aftersaleOrderItemIds: string[] = [];
  /** 本张重做单对应原单的哪些食谱明细 ID（空数组表示整单重做） */
  public remakeSourceOrderItemIds: string[] = [];

  /**
   * Apply for aftersale (申请售后)
   * Phase 9.1: Aftersale request from customer
   * @param type Type of aftersale (REFUND, REMAKE, COMPLAINT)
   * @param reason Customer reason for aftersale
   * @param photos Optional array of photo URLs
   * @param orderItemIds Optional subset of order item IDs for multi-recipe partial aftersale
   * @throws InvalidStateTransitionError if order is not in eligible status
   * @throws ValidationError if reason is not provided
   */
  applyForAftersale(
    type: AftersaleType,
    reason: string,
    photos: string[] = [],
    orderItemIds?: string[],
    options?: { allowWhileActiveRemakeInFlight?: boolean },
  ): void {
    // ===== 2026-09-19 售后窗口重新划分（与小程序 utils/order-aftersale.ts 保持一致）=====
    //
    //  ① 取消窗口：已付款（尚未生成采购清单）—— 我们还没为这一单花钱，可整单取消
    //  ② 锁定期  ：采购中 / 生产中 / 急冻中 —— 已开始投入，不支持退款或重做
    //  ③ 售后窗口：已发货 / 已完成 —— 真正的售后服务（质量问题退款/重做）
    //
    // 投诉建议全程保留：与订单进度无关，且关闭该渠道会把顾客推向平台投诉。
    // PAID 也要允许 REFUND：窗口① 的「取消订单」走的正是这条链路，
    // 只是对顾客呈现为"取消订单"而非"申请退款"。去掉它会让取消功能直接失效。
    const refundStatuses = [
      OrderStatus.PAID,
      OrderStatus.SHIPPED,
      OrderStatus.COMPLETED,
    ];
    const remakeStatuses = [OrderStatus.SHIPPED, OrderStatus.COMPLETED];
    // 试吃装是现货，「重做」没有意义（本来就是早做好的存货）——
    // 出问题走退款，需要补发时由后台另发一单。
    if (type === AftersaleType.REMAKE && this.type === OrderType.TASTING_PACK) {
      throw new ValidationError(
        '试吃装为现货商品，不支持重做。请申请退款，或联系客服补发',
      );
    }
    const complaintStatuses = [
      OrderStatus.PAID,
      OrderStatus.PURCHASING,
      OrderStatus.IN_PRODUCTION,
      OrderStatus.FREEZING,
      OrderStatus.SHIPPED,
      OrderStatus.COMPLETED,
    ];
    const allowedStatuses =
      type === AftersaleType.REMAKE
        ? remakeStatuses
        : type === AftersaleType.COMPLAINT
          ? complaintStatuses
          : refundStatuses;

    const isSequentialPartialAftersale =
      this.status === OrderStatus.AFTERSALE &&
      options?.allowWhileActiveRemakeInFlight === true;

    if (!isSequentialPartialAftersale && !allowedStatuses.includes(this.status)) {
      throw new InvalidStateTransitionError(
        `Cannot apply for ${type} aftersale from status: ${this.status}.`,
      );
    }

    if (!reason || !reason.trim()) {
      throw new ValidationError('Aftersale reason is required');
    }

    // 已完成订单的售后时效：收货后 7 天内可申请退款/重做（投诉不受限）。
    //
    // 这条规则原先只存在于小程序端（utils/order-aftersale.ts），
    // 后端没有对应校验 —— 绕过小程序直接调接口即可无限期申请退款。
    // 现在在领域层补上，保证前后端口径一致、且无法被绕过。
    if (
      this.status === OrderStatus.COMPLETED &&
      type !== AftersaleType.COMPLAINT
    ) {
      const completedAtMs = this.completedAt?.getTime();
      if (
        typeof completedAtMs === 'number' &&
        Number.isFinite(completedAtMs) &&
        Date.now() - completedAtMs > COMPLETED_AFTERSALE_WINDOW_MS
      ) {
        throw new ValidationError(
          '订单确认收货已超过 7 天，无法申请退款或重做；如有问题可提交投诉建议。',
        );
      }
    }

    if (Array.isArray(orderItemIds) && orderItemIds.length > 0) {
      const validIds = new Set((this.items ?? []).map((it) => it.id));
      const deduped = Array.from(
        new Set(orderItemIds.map((id) => String(id).trim()).filter(Boolean)),
      );
      const invalid = deduped.filter((id) => !validIds.has(id));
      if (invalid.length > 0) {
        throw new ValidationError('所选售后食谱不属于当前订单，请刷新后重试');
      }
      this.aftersaleOrderItemIds = deduped;
    } else {
      this.aftersaleOrderItemIds = [];
    }

    this.aftersaleType = type;
    this.aftersaleReason = reason.trim();
    this.aftersalePhotos = photos;
    this.aftersaleSince = new Date();
    if (!isSequentialPartialAftersale) {
      this.transitionTo(OrderStatus.AFTERSALE);
    }
  }

  /**
   * Resolve aftersale (解决售后)
   * Phase 9.1: Admin/staff resolves aftersale request
   * @param resolutionType Type of resolution (refunded, remade, resolved)
   * @throws InvalidStateTransitionError if order is not in AFTERSALE status
   */
  resolveAftersale(
    resolutionType: 'refunded' | 'remade' | 'resolved',
    resolvedTargetStatus: OrderStatus = OrderStatus.COMPLETED,
  ): void {
    if (this.status !== OrderStatus.AFTERSALE) {
      throw new InvalidStateTransitionError(
        `Cannot resolve aftersale from status: ${this.status}. Order must be in AFTERSALE status.`,
      );
    }

    this.aftersaleType = AftersaleType.RESOLVED;

    switch (resolutionType) {
      case 'refunded':
        // Transition to CANCELLED status for refund
        this.cancelledAt = new Date();
        this.cancelledBy = 'admin';
        this.cancellationReason = '售后退款审核通过';
        this.transitionTo(OrderStatus.CANCELLED);
        break;
      case 'remade':
        // Transition back to IN_PRODUCTION for remake
        this.transitionTo(OrderStatus.IN_PRODUCTION);
        break;
      case 'resolved':
        if (resolvedTargetStatus === OrderStatus.CANCELLED) {
          throw new InvalidStateTransitionError(
            'Resolved aftersale cannot target CANCELLED status',
          );
        }
        if (resolvedTargetStatus === OrderStatus.COMPLETED && !this.completedAt) {
          this.completedAt = new Date();
        }
        this.transitionTo(resolvedTargetStatus);
        break;
    }
  }

  /**
   * Update order address
   * Allowed when order.status < SHIPPED
   * @param addressId New address ID
   * @param address Full address object (for validation)
   * @throws InvalidStateTransitionError if order is already shipped
   */
  updateAddress(
    addressId: string,
    address: {
      id: string;
      recipientName: string;
      phone: string;
      region: { province: string; city: string; district?: string };
      detail: string;
    },
  ): void {
    // Cannot change address after shipping
    if (
      this.status === OrderStatus.SHIPPED ||
      this.status === OrderStatus.COMPLETED ||
      this.status === OrderStatus.CANCELLED
    ) {
      throw new InvalidStateTransitionError(
        `Cannot update address for order in status: ${this.status}`,
      );
    }

    // Validate address data
    if (
      !address.recipientName ||
      !address.phone ||
      !address.region ||
      !address.detail
    ) {
      throw new ValidationError('Address information is incomplete');
    }

    // Update address reference
    (this as any).addressId = addressId;
    (this as any).address = address;
    this.shippingAddressSnapshot = {
      id: address.id,
      recipientName: address.recipientName,
      phone: address.phone,
      region: {
        province: address.region.province,
        city: address.region.city,
        district: address.region.district,
      },
      detail: address.detail,
    };
  }

  /**
   * 校验这张订单是否还允许改制作日期（不看具体日期，只看订单本身）。
   *
   * 规则：
   *   - 试吃装是现货，没有制作日期；
   *   - 采购开始以后（采购中/制作/急冻/发货/完成/取消/售后）不允许再改。
   *
   * @throws ValidationError 试吃装订单
   * @throws InvalidStateTransitionError 采购开始后
   */
  assertTargetDateEditable(): void {
    if (this.type === OrderType.TASTING_PACK) {
      throw new ValidationError('试吃装是现货，没有制作日期');
    }

    if (
      this.status === OrderStatus.PURCHASING ||
      this.status === OrderStatus.IN_PRODUCTION ||
      this.status === OrderStatus.FREEZING ||
      this.status === OrderStatus.SHIPPED ||
      this.status === OrderStatus.COMPLETED ||
      this.status === OrderStatus.CANCELLED ||
      this.status === OrderStatus.AFTERSALE
    ) {
      throw new InvalidStateTransitionError(
        `Cannot update target production date for order in status: ${this.status}`,
      );
    }
  }

  /**
   * Update target production date
   * Only before purchasing starts; date must be >= today in Shanghai time
   * @param newDate New target production date
   * @throws InvalidStateTransitionError if order is already in purchasing or later
   * @throws ValidationError if date is invalid or earlier than today
   */
  updateTargetProductionDate(newDate: Date): void {
    this.assertTargetDateEditable();

    // Preserve the first scheduled date for audit/history on the first edit.
    if (!this.originalTargetProductionDate && this.targetProductionDate) {
      (this as any).originalTargetProductionDate = new Date(
        this.targetProductionDate,
      );
    }

    // 可以前后调整，但不能改到今天以前。
    const todayDateStr = TimezoneUtil.toShanghaiDateString(new Date());
    const newDateStr = TimezoneUtil.toShanghaiDateString(newDate);

    if (newDateStr < todayDateStr) {
      throw new ValidationError(
        'Target production date cannot be earlier than today',
      );
    }

    this.targetProductionDate = newDate;
  }

  /**
   * Update admin remark
   * Internal-only note for production staff.
   */
  updateAdminRemark(remark: string | null | undefined): void {
    if (remark === null || remark === undefined) {
      this.adminRemark = null;
      return;
    }

    const normalized = remark.trim();
    if (!normalized) {
      this.adminRemark = null;
      return;
    }

    if (normalized.length > 200) {
      throw new ValidationError('Admin remark must be 200 characters or less');
    }

    this.adminRemark = normalized;
  }
}

/**
 * 已完成订单的售后时效：收货后 7 天内可申请退款 / 重做。
 * 与小程序端 `utils/order-aftersale.ts` 的 COMPLETED_AFTERSALE_WINDOW_MS 保持一致。
 */
export const COMPLETED_AFTERSALE_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
