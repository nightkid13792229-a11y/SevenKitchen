import { WechatPaymentService } from '../../../src/application/payment/wechat-payment.service';

describe('WechatPaymentService', () => {
  const paymentConfig = {
    enabled: true,
    provider: 'WECHAT_PAY',
    mode: 'PRODUCTION',
    appId: 'wx-test',
    mchId: 'mch-test',
    merchantSerialNumber: 'serial-test',
    apiV3Key: '12345678901234567890123456789012',
    privateKeyPem: 'private-key',
    notifyUrl: 'https://example.com/api/v1/payments/wechat/notify',
    refundNotifyUrl: null,
    paymentTimeoutMinutes: 30,
    autoCloseUnpaid: true,
    allowRefund: true,
  };

  function createService() {
    const prisma = {
      paymentConfig: {
        upsert: jest.fn().mockResolvedValue(paymentConfig),
      },
      order: {
        findUnique: jest.fn().mockResolvedValue({
          id: '748d36b6-4c84-4b47-b32c-7996c33a016c',
          amountTotal: 359,
        }),
      },
    };
    const orderService = {
      processPayment: jest.fn().mockResolvedValue(undefined),
    };
    const wechatShippingUploadService = {
      reportSpecialOrderForOrder: jest.fn().mockResolvedValue(undefined),
    };
    const service = new WechatPaymentService(
      prisma as any,
      orderService as any,
      wechatShippingUploadService as any,
    );

    return { service, prisma, orderService, wechatShippingUploadService };
  }

  it('accepts a successful payment when WeChat coupons reduce payer_total but total matches the order amount', async () => {
    const { service, orderService, wechatShippingUploadService } =
      createService();

    jest.spyOn(service as any, 'decryptResource').mockReturnValue({
      out_trade_no: '748d36b64c844b47b32c7996c33a016c',
      trade_state: 'SUCCESS',
      transaction_id: '420000312620260607123456294303',
      amount: {
        total: 35900,
        payer_total: 35882,
        currency: 'CNY',
        payer_currency: 'CNY',
      },
      promotion_detail: [
        {
          name: '银行卡多笔立减',
          amount: 18,
          wechatpay_contribute: 18,
          merchant_contribute: 0,
        },
      ],
    });

    await expect(
      service.handleWechatNotify({
        resource: {
          ciphertext: 'ciphertext',
          nonce: 'nonce',
          associated_data: 'associated-data',
        },
      }),
    ).resolves.toEqual({ handled: true, tradeState: 'SUCCESS' });

    expect(orderService.processPayment).toHaveBeenCalledWith(
      '748d36b6-4c84-4b47-b32c-7996c33a016c',
      'WECHAT_PAY',
      'system',
      null,
      '420000312620260607123456294303',
    );
    expect(
      wechatShippingUploadService.reportSpecialOrderForOrder,
    ).toHaveBeenCalledWith(
      '748d36b6-4c84-4b47-b32c-7996c33a016c',
      'system',
      null,
    );
  });

  /**
   * 全额退款停单（2026-12-04）
   *
   * 老板把 SK20261203-001（¥938.59）全额退了，订单还停在「采购中」，
   * 当天照样排产 —— 因为退款只写退款流水、不动订单状态。
   */
  describe('createRefund · 全额退款停单', () => {
    function createRefundService(options: {
      orderStatus?: string;
      amountTotal?: number;
      refundedSoFar?: number;
      wechatStatus?: string;
    } = {}) {
      const prisma: any = {
        paymentConfig: { upsert: jest.fn().mockResolvedValue(paymentConfig) },
        user: {
          findUnique: jest.fn().mockResolvedValue({
            nickname: '老板',
            phone: '13800000000',
            role: 'ADMIN',
          }),
        },
        order: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'o1',
            status: options.orderStatus ?? 'PAID',
            amountTotal: options.amountTotal ?? 938.59,
            paymentStatus: 'SUCCESS',
            paidAt: new Date(),
            paymentMethod: 'WECHAT_PAY',
            cancellationReason: null,
          }),
        },
        orderRefundRecord: {
          findFirst: jest.fn().mockResolvedValue(null),
          create: jest.fn().mockResolvedValue({
            id: 'r1',
            outRefundNo: 'RF1',
            refundId: null,
            status: 'PENDING',
            adjustmentId: null,
          }),
          update: jest.fn().mockResolvedValue({
            id: 'r1',
            outRefundNo: 'RF1',
            refundId: 'wx-r1',
            status: options.wechatStatus ?? 'SUCCESS',
            adjustmentId: 'a1',
          }),
          aggregate: jest.fn().mockResolvedValue({
            _sum: { amount: options.refundedSoFar ?? options.amountTotal ?? 938.59 },
          }),
        },
        orderOfflineRefund: {
          findFirst: jest.fn().mockResolvedValue(null),
          aggregate: jest.fn().mockResolvedValue({ _sum: { amount: null } }),
        },
        purchaseList: {
          findFirst: jest.fn().mockResolvedValue(null),
        },
        inventoryAllocation: {
          findFirst: jest.fn().mockResolvedValue(null),
        },
        orderSettlementAdjustment: {
          findFirst: jest.fn().mockResolvedValue(null),
          upsert: jest.fn().mockResolvedValue({ id: 'a1' }),
        },
      };
      const orderService = {
        processPayment: jest.fn(),
        cancelOrder: jest.fn().mockResolvedValue({}),
      };
      const service = new WechatPaymentService(
        prisma,
        orderService as any,
        { reportSpecialOrderForOrder: jest.fn() } as any,
      );
      jest
        .spyOn(service as any, 'getRuntimePaymentConfig')
        .mockResolvedValue(paymentConfig);
      jest.spyOn(service as any, 'callWechatPay').mockResolvedValue({
        status: options.wechatStatus ?? 'SUCCESS',
        refund_id: 'wx-r1',
        success_time: '2026-12-04T03:00:00+08:00',
      });
      return { service, prisma, orderService };
    }

    it('★ 全额退款 + 勾了停单：退款成功后把订单取消', async () => {
      const { service, orderService } = createRefundService();

      const result = await service.createRefund({
        orderId: 'o1',
        amount: 938.59,
        reason: '整单退回',
        cancelOrder: true,
      });

      expect(result.orderStopped).toBe(true);
      expect(orderService.cancelOrder).toHaveBeenCalledWith(
        'o1',
        expect.stringContaining('全额退款自动停单'),
        'admin',
        null,
      );
    });

    it('只退了其中一部分：不动订单（单子还得继续做）', async () => {
      const { service, orderService } = createRefundService({
        amountTotal: 902.81,
        refundedSoFar: 91,
      });

      const result = await service.createRefund({
        orderId: 'o1',
        amount: 91,
        reason: '老客户折扣',
        cancelOrder: true,
      });

      expect(result.orderStopped).toBe(false);
      expect(orderService.cancelOrder).not.toHaveBeenCalled();
    });

    it('没勾停单：钱退满也不取消', async () => {
      const { service, orderService } = createRefundService();

      const result = await service.createRefund({
        orderId: 'o1',
        amount: 938.59,
        reason: '整单退回',
      });

      expect(result.orderStopped).toBe(false);
      expect(orderService.cancelOrder).not.toHaveBeenCalled();
    });

    it('已发货的单：钱退了也不取消（顾客还要看物流）', async () => {
      const { service, orderService } = createRefundService({
        orderStatus: 'SHIPPED',
      });

      const result = await service.createRefund({
        orderId: 'o1',
        amount: 938.59,
        reason: '整单退回',
        cancelOrder: true,
      });

      expect(result.orderStopped).toBe(false);
      expect(orderService.cancelOrder).not.toHaveBeenCalled();
    });

    it('微信回处理中：当场不停，把标记写进调整记录等回调', async () => {
      const { service, prisma, orderService } = createRefundService({
        wechatStatus: 'PROCESSING',
      });

      const result = await service.createRefund({
        orderId: 'o1',
        amount: 938.59,
        reason: '整单退回',
        cancelOrder: true,
      });

      expect(result.orderStopped).toBe(false);
      expect(orderService.cancelOrder).not.toHaveBeenCalled();
      const upsertArg = prisma.orderSettlementAdjustment.upsert.mock.calls[0][0];
      expect(upsertArg.create.metadata.cancelOnSuccess).toBe(true);
    });

    it('客户已付款自助取消：使用 CUSTOMER_CANCEL 来源且无 adminId 时可全额退款并停单', async () => {
      const { service, prisma, orderService } = createRefundService();

      const result = await service.createRefund({
        orderId: 'o1',
        amount: 938.59,
        reason: '用户主动取消',
        adminId: null,
        source: 'CUSTOMER_CANCEL',
        cancelOrder: true,
      });

      expect(result.orderStopped).toBe(true);
      expect(prisma.orderRefundRecord.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            source: 'CUSTOMER_CANCEL',
            operatorId: null,
          }),
        }),
      );
      expect(orderService.cancelOrder).toHaveBeenCalledWith(
        'o1',
        expect.stringContaining('全额退款自动停单：用户主动取消'),
        'admin',
        null,
      );
    });

    it('退款处理中重复点击：幂等复用在途退款记录，不重复调用微信退款', async () => {
      const { service, prisma } = createRefundService({
        wechatStatus: 'PROCESSING',
      });
      prisma.orderRefundRecord.findFirst
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({
          id: 'r-in-flight',
          outRefundNo: 'RF-IN-FLIGHT',
          refundId: 'wx-in-flight',
          status: 'PROCESSING',
          adjustmentId: 'a1',
        });
      const callSpy = jest.spyOn(service as any, 'callWechatPay');

      const result = await service.createRefund({
        orderId: 'o1',
        amount: 938.59,
        reason: '用户主动取消',
        adminId: null,
        source: 'CUSTOMER_CANCEL',
        cancelOrder: true,
      });

      expect(result.reused).toBe(true);
      expect(result.status).toBe('PROCESSING');
      expect(result.outRefundNo).toBe('RF-IN-FLIGHT');
      expect(callSpy).not.toHaveBeenCalled();
      expect(prisma.orderRefundRecord.create).not.toHaveBeenCalled();
    });

    it('客户已付款自助取消：此前已有部分退款时不伪装全额成功，直接拦下转人工', async () => {
      const { service, prisma } = createRefundService({
        amountTotal: 938.59,
      });
      prisma.orderRefundRecord.findFirst.mockResolvedValueOnce({
        id: 'r-partial',
        outRefundNo: 'RF-PARTIAL',
        refundId: 'wx-partial',
        amount: 91,
        status: 'SUCCESS',
        success: true,
        adjustmentId: 'a-partial',
      });
      prisma.orderRefundRecord.aggregate.mockResolvedValueOnce({
        _sum: { amount: 91 },
      });

      await expect(
        service.createRefund({
          orderId: 'o1',
          amount: 938.59,
          reason: '用户主动取消',
          adminId: null,
          source: 'CUSTOMER_CANCEL',
          cancelOrder: true,
        }),
      ).rejects.toThrow('该订单已有部分退款记录，无法自助取消，请联系客服处理');
    });

    it('客户已付款自助取消：发微信前复核发现已进采购/库存占货时立即拦截', async () => {
      const { service, prisma } = createRefundService();
      prisma.inventoryAllocation.findFirst.mockResolvedValueOnce({
        id: 'alloc-race',
      });
      const callSpy = jest.spyOn(service as any, 'callWechatPay');

      await expect(
        service.createRefund({
          orderId: 'o1',
          amount: 938.59,
          reason: '用户主动取消',
          adminId: null,
          source: 'CUSTOMER_CANCEL',
          cancelOrder: true,
        }),
      ).rejects.toThrow('订单已开始采购，无法自助取消，请联系客服');

      expect(callSpy).not.toHaveBeenCalled();
      expect(prisma.orderRefundRecord.create).not.toHaveBeenCalled();
    });

    it('锁死阶段 1A：PURCHASING / IN_PRODUCTION / FREEZING 禁止退满全额或勾选停单', async () => {
      for (const status of ['PURCHASING', 'IN_PRODUCTION', 'FREEZING']) {
        const { service } = createRefundService({
          orderStatus: status,
          amountTotal: 300,
        });
        await expect(
          service.createRefund({
            orderId: 'o1',
            amount: 300,
            reason: '整单退回',
            adminId: 'admin-1',
          }),
        ).rejects.toThrow(/退差价|部分退款/);

        await expect(
          service.createRefund({
            orderId: 'o1',
            amount: 100,
            reason: '退差价但勾停单',
            adminId: 'admin-1',
            cancelOrder: true,
          }),
        ).rejects.toThrow(/进入采购后|不可直接取消/);
      }
    });

    it('ADMIN_CANCEL：PAID 未进采购鲜食单允许全额原路退并停单；已进采购单时拦截', async () => {
      const { service, orderService, prisma } = createRefundService({
        orderStatus: 'PAID',
        amountTotal: 300,
      });

      const res = await service.createRefund({
        orderId: 'o1',
        amount: 300,
        reason: '下错狗狗',
        adminId: 'admin-1',
        source: 'ADMIN_CANCEL',
        cancelOrder: true,
      });

      expect(res.orderStopped).toBe(true);
      expect(orderService.cancelOrder).toHaveBeenCalledWith(
        'o1',
        expect.stringContaining('下错狗狗'),
        'admin',
        'admin-1',
      );
      expect(prisma.orderRefundRecord.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ source: 'ADMIN_CANCEL' }),
        }),
      );

      const blocked = createRefundService({
        orderStatus: 'PAID',
        amountTotal: 300,
      });
      blocked.prisma.purchaseList.findFirst.mockResolvedValueOnce({
        id: 'pl-1',
      });
      await expect(
        blocked.service.createRefund({
          orderId: 'o1',
          amount: 300,
          reason: '下错狗狗',
          adminId: 'admin-1',
          source: 'ADMIN_CANCEL',
          cancelOrder: true,
        }),
      ).rejects.toThrow(/采购|占货/);
    });

    it('ADMIN_CANCEL：PAID 试吃装全额退成功后停单并传递真实 adminId（触发试吃库存释放）', async () => {
      const { service, prisma, orderService } = createRefundService({
        orderStatus: 'PAID',
        amountTotal: 99,
      });
      prisma.order.findUnique.mockResolvedValue({
        id: 'o-tasting',
        type: 'TASTING_PACK',
        status: 'PAID',
        amountTotal: 99,
        paymentStatus: 'SUCCESS',
        paidAt: new Date(),
        paymentMethod: 'WECHAT_PAY',
        cancellationReason: null,
      });

      const res = await service.createRefund({
        orderId: 'o-tasting',
        amount: 99,
        reason: '顾客改主意',
        adminId: 'admin-42',
        source: 'ADMIN_CANCEL',
        cancelOrder: true,
      });

      expect(res.orderStopped).toBe(true);
      expect(orderService.cancelOrder).toHaveBeenCalledWith(
        'o-tasting',
        expect.stringContaining('顾客改主意'),
        'admin',
        'admin-42',
      );
    });
  });

  describe('Task 6: syncPendingRefunds active reconciliation fallback', () => {
    it('reconciles PROCESSING -> SUCCESS (cancels order) and PROCESSING -> ABNORMAL (clears lock without cancelling)', async () => {
      const prisma: any = {
        paymentConfig: { upsert: jest.fn().mockResolvedValue(paymentConfig) },
        orderRefundRecord: {
          findMany: jest.fn().mockResolvedValue([
            {
              id: 'rec-ok',
              orderId: 'o-ok',
              outTradeNo: 'ook',
              outRefundNo: 'RF-OK',
              status: 'PROCESSING',
              operatorId: 'admin-1',
            },
            {
              id: 'rec-abn',
              orderId: 'o-abn',
              outTradeNo: 'oabn',
              outRefundNo: 'RF-ABN',
              status: 'PROCESSING',
              operatorId: 'admin-1',
            },
          ]),
          findUnique: jest.fn(async ({ where }: any) =>
            where.outRefundNo === 'RF-OK'
              ? { id: 'rec-ok', orderId: 'o-ok', outRefundNo: 'RF-OK', status: 'PROCESSING', operatorId: 'admin-1', adjustmentId: 'adj-ok' }
              : { id: 'rec-abn', orderId: 'o-abn', outRefundNo: 'RF-ABN', status: 'PROCESSING', operatorId: 'admin-1', adjustmentId: 'adj-abn' },
          ),
          update: jest.fn().mockResolvedValue({}),
          aggregate: jest.fn().mockResolvedValue({ _sum: { amount: 200 } }),
        },
        orderSettlementAdjustment: {
          findFirst: jest.fn(async ({ where }: any) =>
            where.sourceId === 'RF-OK'
              ? { id: 'adj-ok', orderId: 'o-ok', reason: '下错狗狗', createdById: 'admin-1', metadata: { cancelOnSuccess: true } }
              : { id: 'adj-abn', orderId: 'o-abn', reason: '下错狗狗', createdById: 'admin-1', metadata: { cancelOnSuccess: true } },
          ),
          update: jest.fn().mockResolvedValue({}),
        },
        order: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'o-ok',
            status: 'PAID',
            type: 'TASTING_PACK',
            amountTotal: 200,
          }),
        },
        orderOfflineRefund: {
          aggregate: jest.fn().mockResolvedValue({ _sum: { amount: 0 } }),
        },
        aftersaleCase: { findMany: jest.fn().mockResolvedValue([]) },
        supplementOrder: { findMany: jest.fn().mockResolvedValue([]) },
        customRecipeOrder: { findMany: jest.fn().mockResolvedValue([]) },
      };
      const orderService = {
        processPayment: jest.fn(),
        cancelOrder: jest.fn().mockResolvedValue({}),
      };
      const service = new WechatPaymentService(
        prisma,
        orderService as any,
        { reportSpecialOrderForOrder: jest.fn() } as any,
      );
      jest
        .spyOn(service as any, 'getRuntimePaymentConfig')
        .mockResolvedValue(paymentConfig);
      jest
        .spyOn(service as any, 'callWechatPay')
        .mockImplementation(async (_method: any, path: any) => {
          if (String(path).includes('RF-OK')) {
            return {
              out_trade_no: 'o-ok',
              out_refund_no: 'RF-OK',
              refund_id: 'wx-ok',
              status: 'SUCCESS',
              success_time: '2026-12-15T10:00:00+08:00',
            };
          }
          return {
            out_trade_no: 'o-abn',
            out_refund_no: 'RF-ABN',
            refund_id: 'wx-abn',
            status: 'ABNORMAL',
          };
        });

      const summary = await service.syncPendingRefunds();

      expect(summary).toEqual({ checked: 2, succeeded: 1, failed: 1 });
      expect(orderService.cancelOrder).toHaveBeenCalledTimes(1);
      expect(orderService.cancelOrder).toHaveBeenCalledWith(
        'o-ok',
        expect.stringContaining('下错狗狗'),
        'admin',
        'admin-1',
      );
      expect(prisma.orderRefundRecord.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'rec-abn' },
          data: expect.objectContaining({ status: 'ABNORMAL' }),
        }),
      );
    });

    it('Review #1: createSupplementRefundForCase retries CLOSED/ABNORMAL with a fresh outRefundNo', async () => {
      const prisma: any = {
        paymentConfig: { upsert: jest.fn().mockResolvedValue(paymentConfig) },
        aftersaleCase: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'case-closed',
            caseNo: 'AS202612150001',
            orderType: 'SUPPLEMENT',
            orderId: 'sup-1',
            status: 'PROCESSING',
            requestType: 'REFUND',
            requestedReason: '取消',
            refundStatus: 'CLOSED',
            refundOutNo: 'RF_SUP_OLD_CLOSED',
            refundAmount: 100,
            handlerId: 'admin-1',
          }),
          findMany: jest.fn().mockResolvedValue([]),
          updateMany: jest.fn().mockResolvedValue({ count: 1 }),
          update: jest.fn().mockResolvedValue({}),
        },
        supplementOrder: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'sup-1',
            orderNo: 'SP20261215001',
            status: 'PAID',
            paymentMethod: 'WECHAT_PAY',
            amountTotal: 100,
          }),
        },
      };
      const service = new WechatPaymentService(
        prisma,
        { processPayment: jest.fn() } as any,
        { reportSpecialOrderForOrder: jest.fn() } as any,
      );
      jest
        .spyOn(service as any, 'getRuntimePaymentConfig')
        .mockResolvedValue(paymentConfig);
      const callSpy = jest
        .spyOn(service as any, 'callWechatPay')
        .mockResolvedValue({
          refund_id: 'wx-retry-1',
          status: 'PROCESSING',
        });

      const res = await service.createSupplementRefundForCase({
        caseId: 'case-closed',
        amount: 100,
        reason: '重新退款',
        adminId: 'admin-1',
      });

      expect(res.status).toBe('PROCESSING');
      expect(res.outRefundNo).not.toBe('RF_SUP_OLD_CLOSED');
      const reqBody = callSpy.mock.calls[0][2] as any;
      expect(reqBody.out_refund_no).toBe(res.outRefundNo);
      expect(prisma.aftersaleCase.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'case-closed', refundStatus: 'CLOSED' },
          data: expect.objectContaining({
            refundStatus: 'PENDING',
            refundOutNo: res.outRefundNo,
          }),
        }),
      );
    });

    it('Audit #3: applyFoodRefundResult marks OrderSettlementAdjustment.status = CANCELLED on CLOSED/ABNORMAL', async () => {
      for (const terminalStatus of ['CLOSED', 'ABNORMAL']) {
        const prisma: any = {
          orderRefundRecord: {
            findUnique: jest.fn().mockResolvedValue({
              id: 'rec-1',
              orderId: 'order-1',
              outRefundNo: 'RF_TERM_1',
              adjustmentId: 'adj-1',
              status: 'PROCESSING',
            }),
            update: jest.fn().mockResolvedValue({}),
          },
          orderSettlementAdjustment: {
            findFirst: jest.fn().mockResolvedValue({
              id: 'adj-1',
              orderId: 'order-1',
              externalRef: 'RF_TERM_1',
              status: 'PENDING',
              metadata: { source: 'ADMIN_CANCEL' },
            }),
            update: jest.fn().mockResolvedValue({}),
          },
        };
        const service = new WechatPaymentService(
          prisma,
          { processPayment: jest.fn() } as any,
          { reportSpecialOrderForOrder: jest.fn() } as any,
        );

        await (service as any).applyFoodRefundResult(
          { refund_status: terminalStatus, refund_id: 'wx-rf-term' },
          'RF_TERM_1',
        );

        expect(prisma.orderSettlementAdjustment.update).toHaveBeenCalledWith(
          expect.objectContaining({
            where: { id: 'adj-1' },
            data: expect.objectContaining({
              status: 'CANCELLED',
              metadata: expect.objectContaining({
                refundStatus: terminalStatus,
              }),
            }),
          }),
        );
      }
    });

    it('Audit #4 & #12: createCustomRecipeRefund rejects 0-yuan self-use/gift orders and uses pre-call CAS + FAILED rollback', async () => {
      const prisma: any = {
        customRecipeOrder: {
          findFirst: jest.fn().mockResolvedValue({
            id: 'cr-self-1',
            orderId: 'CR_SELF_1',
            amount: 0,
            isSelfUse: true,
            isGift: false,
            paymentChannel: 'SELF_USE',
            paymentConfirmedAt: new Date(),
            refundStatus: null,
          }),
          findUnique: jest.fn(),
          updateMany: jest.fn().mockResolvedValue({ count: 1 }),
          update: jest.fn().mockResolvedValue({}),
        },
      };
      const service = new WechatPaymentService(
        prisma,
        { processPayment: jest.fn() } as any,
        { reportSpecialOrderForOrder: jest.fn() } as any,
      );
      jest
        .spyOn(service as any, 'getRuntimePaymentConfig')
        .mockResolvedValue(paymentConfig);
      const callSpy = jest.spyOn(service as any, 'callWechatPay');

      await expect(
        service.createCustomRecipeRefund({
          orderId: 'CR_SELF_1',
          reason: '测试',
        }),
      ).rejects.toThrow(/0元内部自用/);
      expect(callSpy).not.toHaveBeenCalled();

      // Paid online order: concurrent CAS failure reuses in-flight refund without calling WeChat
      prisma.customRecipeOrder.findFirst.mockResolvedValueOnce({
        id: 'cr-paid-1',
        orderId: 'CR_PAID_1',
        amount: 299,
        isSelfUse: false,
        isGift: false,
        paymentChannel: 'WECHAT_ONLINE',
        paymentConfirmedAt: new Date(),
        refundStatus: null,
      });
      prisma.customRecipeOrder.updateMany.mockResolvedValueOnce({ count: 0 });
      prisma.customRecipeOrder.findUnique.mockResolvedValueOnce({
        id: 'cr-paid-1',
        orderId: 'CR_PAID_1',
        refundStatus: 'PENDING',
        refundOutNo: 'CRR_EXISTING',
        refundId: null,
        refundAmount: 299,
      });

      const concurrent = await service.createCustomRecipeRefund({
        orderId: 'CR_PAID_1',
        reason: '并发重复点击',
      });
      expect(concurrent.reused).toBe(true);
      expect(concurrent.outRefundNo).toBe('CRR_EXISTING');
      expect(callSpy).not.toHaveBeenCalled();

      // Paid online order: WeChat API throws -> CAS claimed PENDING then reverted to FAILED
      prisma.customRecipeOrder.findFirst.mockResolvedValueOnce({
        id: 'cr-paid-2',
        orderId: 'CR_PAID_2',
        amount: 299,
        isSelfUse: false,
        isGift: false,
        paymentChannel: 'WECHAT_ONLINE',
        paymentConfirmedAt: new Date(),
        refundStatus: null,
      });
      prisma.customRecipeOrder.updateMany.mockResolvedValueOnce({ count: 1 });
      callSpy.mockRejectedValueOnce(new Error('WeChat network timeout'));

      await expect(
        service.createCustomRecipeRefund({
          orderId: 'CR_PAID_2',
          reason: '微信超时测试',
        }),
      ).rejects.toThrow('WeChat network timeout');
      expect(prisma.customRecipeOrder.updateMany).toHaveBeenLastCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ id: 'cr-paid-2' }),
          data: expect.objectContaining({ refundStatus: 'PENDING' }),
        }),
      );
      expect(prisma.customRecipeOrder.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'cr-paid-2' },
          data: expect.objectContaining({ refundStatus: 'FAILED' }),
        }),
      );
    });

    it('Audit #11: createSupplementRefundForCase passes updated outRefundNo & refundAmount to finalizeSupplementCaseRefundSuccess on sync SUCCESS', async () => {
      const prisma: any = {
        paymentConfig: { upsert: jest.fn().mockResolvedValue(paymentConfig) },
        aftersaleCase: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'case-sync-ok',
            caseNo: 'AS202612150009',
            orderType: 'SUPPLEMENT',
            orderId: 'sup-sync-1',
            status: 'PROCESSING',
            requestType: 'REFUND',
            requestedReason: '同步退款',
            refundStatus: 'CLOSED',
            refundOutNo: 'RF_OLD_STALE',
            refundAmount: 100,
            handlerId: 'admin-1',
          }),
          findMany: jest.fn().mockResolvedValue([]),
          updateMany: jest.fn().mockResolvedValue({ count: 1 }),
          update: jest.fn().mockResolvedValue({}),
        },
        supplementOrder: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'sup-sync-1',
            orderNo: 'SP20261215009',
            status: 'PAID',
            paymentMethod: 'WECHAT_PAY',
            amountTotal: 100,
          }),
        },
        supplementOrderEvent: { create: jest.fn().mockResolvedValue({}) },
      };
      const service = new WechatPaymentService(
        prisma,
        { processPayment: jest.fn() } as any,
        { reportSpecialOrderForOrder: jest.fn() } as any,
      );
      jest
        .spyOn(service as any, 'getRuntimePaymentConfig')
        .mockResolvedValue(paymentConfig);
      jest.spyOn(service as any, 'callWechatPay').mockResolvedValue({
        refund_id: 'wx-sync-ok',
        status: 'SUCCESS',
      });
      const finalizeSpy = jest
        .spyOn(service as any, 'finalizeSupplementCaseRefundSuccess')
        .mockResolvedValue(undefined);

      const res = await service.createSupplementRefundForCase({
        caseId: 'case-sync-ok',
        amount: 100,
        reason: '同步成功测试',
        adminId: 'admin-1',
      });

      expect(res.status).toBe('SUCCESS');
      expect(finalizeSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'case-sync-ok',
          refundAmount: 100,
          refundOutNo: res.outRefundNo,
        }),
        'wx-sync-ok',
        null,
      );
      expect(finalizeSpy.mock.calls[0][0].refundOutNo).not.toBe('RF_OLD_STALE');
    });
  });
});
