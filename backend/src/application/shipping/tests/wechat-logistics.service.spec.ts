import { NotFoundException } from '@nestjs/common';
import { WechatLogisticsService } from '../wechat-logistics.service';
import { WechatShippingUploadService } from '../wechat-shipping-upload.service';

describe('WechatLogisticsService', () => {
  const createMocks = () => {
    const prisma: any = {
      order: {
        findUnique: jest.fn(),
      },
      supplementOrder: {
        findUnique: jest.fn(),
      },
      orderShipmentPackage: {
        findMany: jest.fn().mockResolvedValue([]),
      },
      orderStatusHistory: {
        create: jest.fn().mockResolvedValue({}),
      },
      paymentConfig: {
        findUnique: jest.fn().mockResolvedValue({ appId: 'wx92924e25093f8f18' }),
      },
      userWechatIdentity: {
        findFirst: jest.fn().mockResolvedValue({ openid: 'openid_payer_1' }),
      },
    };
    const wechatService: any = {
      followWaybill: jest.fn().mockResolvedValue({
        errcode: 0,
        errmsg: 'ok',
        waybill_token: 'follow_token_1',
      }),
      traceWaybill: jest.fn().mockResolvedValue({
        errcode: 0,
        errmsg: 'ok',
        waybill_token: 'trace_token_1',
      }),
    };
    const service = new WechatLogisticsService(prisma, wechatService);
    return { prisma, wechatService, service };
  };

  it('syncs follow_waybill for every active split package and writes audit history', async () => {
    const { prisma, wechatService, service } = createMocks();
    prisma.order.findUnique.mockResolvedValue({
      id: 'order-fresh-1',
      status: 'SHIPPED',
      customerId: 'cust-1',
      paymentMethod: 'WECHAT_PAY',
      paymentStatus: 'SUCCESS',
      transactionId: '4200001234567890',
      trackingNumber: 'SF001',
      carrierCode: '顺丰速运',
      customer: { id: 'cust-1', wechatOpenid: 'legacy_openid', phone: '13800001111' },
      address: { phone: '13912345678' },
      items: [
        {
          packageCount: 7,
          recipeSnapshot: {
            name: '牛肉南瓜鲜食',
            coverImageUrl: 'https://img.sevenkitchen.cloud/covers/beef.jpg',
          },
        },
      ],
    });
    prisma.orderShipmentPackage.findMany.mockResolvedValue([
      { carrierCode: '顺丰速运', trackingNumber: 'SF001' },
      { carrierCode: 'SF', trackingNumber: 'SF002' },
    ]);

    const result = await service.followForFreshOrder('order-fresh-1');

    expect(result.success).toBe(true);
    expect(result.packages).toHaveLength(2);
    expect(prisma.orderShipmentPackage.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          shipment: expect.objectContaining({
            cancelledAt: null,
          }),
        }),
      }),
    );
    expect(wechatService.followWaybill).toHaveBeenCalledTimes(2);
    expect(wechatService.followWaybill).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        openid: 'openid_payer_1',
        trans_id: '4200001234567890',
        receiver_phone: '13912345678',
        delivery_id: 'SF',
        waybill_id: 'SF001',
        order_detail_path: 'pages/order-detail/index?id=order-fresh-1',
        goods_info: {
          detail_list: [
            {
              goods_name: '牛肉南瓜鲜食',
              goods_img_url: 'https://img.sevenkitchen.cloud/covers/beef.jpg',
              goods_desc: '共 7 袋',
            },
          ],
        },
      }),
      'wx92924e25093f8f18',
    );
    expect(prisma.orderStatusHistory.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          orderId: 'order-fresh-1',
          metadata: expect.objectContaining({
            event: 'WECHAT_LOGISTICS_FOLLOW',
            success: true,
          }),
        }),
      }),
    );
  });

  it('skips follow_waybill for offline or non-SUCCESS fresh orders', async () => {
    const { prisma, wechatService, service } = createMocks();
    prisma.order.findUnique.mockResolvedValueOnce({
      id: 'order-offline-1',
      status: 'SHIPPED',
      customerId: 'cust-1',
      paymentMethod: 'OFFLINE_WECHAT',
      paymentStatus: 'SUCCESS',
      transactionId: null,
      trackingNumber: 'SF001',
      carrierCode: 'SF',
      customer: { id: 'cust-1', wechatOpenid: 'openid_1' },
      address: { phone: '13912345678' },
      items: [],
    });

    const offlineRes = await service.followForFreshOrder('order-offline-1');
    expect(offlineRes.success).toBe(true);
    expect(offlineRes.skipped).toBe(true);

    prisma.order.findUnique.mockResolvedValueOnce({
      id: 'order-pending-1',
      status: 'SHIPPED',
      customerId: 'cust-1',
      paymentMethod: 'WECHAT_PAY',
      paymentStatus: 'PENDING',
      transactionId: '420000111',
      trackingNumber: 'SF001',
      carrierCode: 'SF',
      customer: { id: 'cust-1', wechatOpenid: 'openid_1' },
      address: { phone: '13912345678' },
      items: [],
    });

    const pendingRes = await service.followForFreshOrder('order-pending-1');
    expect(pendingRes.success).toBe(true);
    expect(pendingRes.skipped).toBe(true);
    expect(wechatService.followWaybill).not.toHaveBeenCalled();
  });

  it('syncs follow_waybill for a WeChat-paid supplement order with supplement detail path', async () => {
    const { prisma, wechatService, service } = createMocks();
    prisma.supplementOrder.findUnique.mockResolvedValue({
      id: 'supp-1',
      userId: 'user-1',
      paymentMethod: 'WECHAT_PAY',
      paymentStatus: 'SUCCESS',
      transactionId: '4200009999888877',
      trackingNumber: 'SF999',
      carrierCode: '顺丰',
      shippingAddressSnapshot: { phone: '13700002222' },
      user: { id: 'user-1', wechatOpenid: 'legacy_openid' },
      items: [{ name: '维生素E软胶囊', bags: 14 }],
    });

    const result = await service.followForSupplementOrder('supp-1');
    expect(result.success).toBe(true);
    expect(wechatService.followWaybill).toHaveBeenCalledWith(
      expect.objectContaining({
        openid: 'openid_payer_1',
        trans_id: '4200009999888877',
        receiver_phone: '13700002222',
        delivery_id: 'SF',
        waybill_id: 'SF999',
        order_detail_path: 'pages/supplement-order-detail/index?orderId=supp-1',
      }),
      'wx92924e25093f8f18',
    );
  });

  it('fetches, caches, deduplicates, and force-refreshes trace_waybill token', async () => {
    const { prisma, wechatService, service } = createMocks();
    prisma.order.findUnique.mockResolvedValue({
      id: 'order-fresh-2',
      customerId: 'cust-2',
      paymentMethod: 'WECHAT_PAY',
      transactionId: '4200002222333344',
      trackingNumber: 'SF101',
      carrierCode: 'SF',
      customer: { id: 'cust-2', wechatOpenid: 'openid_2' },
      address: { phone: '13811112222' },
      items: [],
    });
    prisma.orderShipmentPackage.findMany.mockResolvedValue([
      { carrierCode: 'SF', trackingNumber: 'SF101' },
      { carrierCode: 'SF', trackingNumber: 'SF102' },
    ]);

    wechatService.traceWaybill
      .mockResolvedValueOnce({ errcode: 0, errmsg: 'ok', waybill_token: 'trace_token_1' })
      .mockResolvedValueOnce({ errcode: 0, errmsg: 'ok', waybill_token: 'trace_token_2' });

    const [first, concurrent] = await Promise.all([
      service.getTraceTokenForFreshOrder('order-fresh-2', 'cust-2', 'SF102'),
      service.getTraceTokenForFreshOrder('order-fresh-2', 'cust-2', 'SF102'),
    ]);
    const cached = await service.getTraceTokenForFreshOrder(
      'order-fresh-2',
      'cust-2',
      'SF102',
    );

    expect(first).toEqual({
      supported: true,
      waybillToken: 'trace_token_1',
      trackingNumber: 'SF102',
      carrierCode: 'SF',
    });
    expect(concurrent).toEqual(first);
    expect(cached).toEqual(first);
    expect(wechatService.traceWaybill).toHaveBeenCalledTimes(1);

    const refreshed = await service.getTraceTokenForFreshOrder(
      'order-fresh-2',
      'cust-2',
      'SF102',
      { forceRefresh: true },
    );
    expect(refreshed.waybillToken).toBe('trace_token_2');
    expect(wechatService.traceWaybill).toHaveBeenCalledTimes(2);
  });

  it('fetches trace token for supplement order and handles trace_waybill failure gracefully', async () => {
    const { prisma, wechatService, service } = createMocks();
    prisma.supplementOrder.findUnique.mockResolvedValue({
      id: 'supp-2',
      userId: 'user-2',
      paymentMethod: 'WECHAT_PAY',
      transactionId: '4200008888777766',
      trackingNumber: 'SF888',
      carrierCode: 'SF',
      shippingAddressSnapshot: { receiverPhone: '13600001111' },
      user: { id: 'user-2' },
      items: [{ name: '藻油', bags: 7 }],
    });
    wechatService.traceWaybill.mockRejectedValueOnce(new Error('timeout'));

    const res = await service.getTraceTokenForSupplementOrder('supp-2', 'user-2');
    expect(res.supported).toBe(false);
    expect(res.trackingNumber).toBe('SF888');
    expect(res.reason).toContain('复制运单号');
  });

  it('throws uniform NotFoundException for both missing and non-owner orders', async () => {
    const { prisma, wechatService, service } = createMocks();
    prisma.order.findUnique.mockResolvedValueOnce(null);
    await expect(
      service.getTraceTokenForFreshOrder('missing-id', 'cust-1'),
    ).rejects.toThrow(NotFoundException);

    prisma.order.findUnique.mockResolvedValueOnce({
      id: 'order-fresh-3',
      customerId: 'cust-real',
      paymentMethod: 'WECHAT_PAY',
      transactionId: '4200002222333344',
      trackingNumber: 'SF101',
      carrierCode: 'SF',
      customer: { id: 'cust-real' },
      address: { phone: '13811112222' },
      items: [],
    });
    await expect(
      service.getTraceTokenForFreshOrder('order-fresh-3', 'other-user'),
    ).rejects.toThrow(NotFoundException);

    prisma.supplementOrder.findUnique.mockResolvedValueOnce({
      id: 'supp-3',
      userId: 'user-real',
      paymentMethod: 'WECHAT_PAY',
      transactionId: '4200002222333344',
      trackingNumber: 'SF101',
      carrierCode: 'SF',
      shippingAddressSnapshot: { phone: '13811112222' },
      user: { id: 'user-real' },
      items: [],
    });
    await expect(
      service.getTraceTokenForSupplementOrder('supp-3', 'other-user'),
    ).rejects.toThrow(NotFoundException);

    expect(wechatService.traceWaybill).not.toHaveBeenCalled();
  });

  it('normalizes known carriers and omits unknown/unverified carrier names', () => {
    const { service } = createMocks();
    expect(service.normalizeExpressCompany('顺丰速运')).toBe('SF');
    expect(service.normalizeExpressCompany('SF EXPRESS')).toBe('SF');
    expect(service.normalizeExpressCompany('京东物流')).toBe('JD');
    expect(service.normalizeExpressCompany('邮政特快')).toBe('EMS');
    expect(service.normalizeExpressCompany('极兔速递')).toBe('JTSD');
    expect(service.normalizeExpressCompany('POSTB')).toBeUndefined();
    expect(service.normalizeExpressCompany('邮政包裹')).toBeUndefined();
    expect(service.normalizeExpressCompany('德邦快递')).toBeUndefined();
  });

  it('enforces HTTPS without custom ports for goods_img_url', () => {
    const { service } = createMocks();
    expect(service.normalizeGoodsImgUrl('http://localhost:3011/a.png')).toBe(
      'https://img.sevenkitchen.cloud/share/share-default.png',
    );
    expect(
      service.normalizeGoodsImgUrl('http://third-party.example.com/a.jpg'),
    ).toBe('https://img.sevenkitchen.cloud/share/share-default.png');
    expect(
      service.normalizeGoodsImgUrl('https://example.com:8443/a.png'),
    ).toBe('https://img.sevenkitchen.cloud/share/share-default.png');
    expect(
      service.normalizeGoodsImgUrl('http://img.sevenkitchen.cloud/a.jpg'),
    ).toBe('https://img.sevenkitchen.cloud/a.jpg');
    expect(service.normalizeGoodsImgUrl('/uploads/x.png')).toBe(
      'https://api.sevenkitchen.cloud/uploads/x.png',
    );
  });

  it('keeps WechatShippingUploadService succeeding even when follow_waybill throws', async () => {
    const prisma: any = {
      order: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'order-upload-1',
          customerId: 'cust-1',
          paymentMethod: 'WECHAT_PAY',
          transactionId: '4200001234',
          trackingNumber: 'SF777',
          carrierCode: 'SF',
          customer: { wechatOpenid: 'openid_1' },
          address: { phone: '13800001111' },
          items: [],
        }),
      },
      paymentConfig: {
        upsert: jest.fn().mockResolvedValue({ appId: 'wx123', mchId: 'mch123' }),
      },
      userWechatIdentity: {
        findFirst: jest.fn().mockResolvedValue({ openid: 'openid_1' }),
      },
      orderShipmentPackage: {
        findMany: jest.fn().mockResolvedValue([]),
      },
    };
    const wechatService: any = {
      uploadShippingInfo: jest.fn().mockResolvedValue({ errcode: 0, errmsg: 'ok' }),
    };
    const logisticsService: any = {
      followForFreshOrder: jest.fn().mockRejectedValue(new Error('network error')),
    };

    const uploadService = new WechatShippingUploadService(
      prisma,
      wechatService,
      logisticsService,
    );
    const result = await uploadService.uploadForOrder('order-upload-1');

    expect(result.success).toBe(true);
    expect(logisticsService.followForFreshOrder).toHaveBeenCalledWith('order-upload-1');
  });
});
