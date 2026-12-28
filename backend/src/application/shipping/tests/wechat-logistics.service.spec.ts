import { NotFoundException } from '@nestjs/common';
import { WechatLogisticsService } from '../wechat-logistics.service';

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
      paymentConfig: {
        upsert: jest.fn().mockResolvedValue({ appId: 'wx92924e25093f8f18' }),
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

  it('syncs follow_waybill for every split package of a WeChat-paid fresh order', async () => {
    const { prisma, wechatService, service } = createMocks();
    prisma.order.findUnique.mockResolvedValue({
      id: 'order-fresh-1',
      customerId: 'cust-1',
      paymentMethod: 'WECHAT_PAY',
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
    expect(wechatService.followWaybill).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        waybill_id: 'SF002',
        delivery_id: 'SF',
      }),
      'wx92924e25093f8f18',
    );
  });

  it('skips follow_waybill for offline fresh orders', async () => {
    const { prisma, wechatService, service } = createMocks();
    prisma.order.findUnique.mockResolvedValue({
      id: 'order-offline-1',
      customerId: 'cust-1',
      paymentMethod: 'OFFLINE_WECHAT',
      transactionId: null,
      trackingNumber: 'SF001',
      carrierCode: 'SF',
      customer: { id: 'cust-1', wechatOpenid: 'openid_1' },
      address: { phone: '13912345678' },
      items: [],
    });

    const result = await service.followForFreshOrder('order-offline-1');
    expect(result.success).toBe(true);
    expect(result.skipped).toBe(true);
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

  it('fetches and caches trace_waybill token for a specific split package', async () => {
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

    const first = await service.getTraceTokenForFreshOrder(
      'order-fresh-2',
      'cust-2',
      'SF102',
    );
    const second = await service.getTraceTokenForFreshOrder(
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
    expect(second).toEqual(first);
    expect(wechatService.traceWaybill).toHaveBeenCalledTimes(1);
    expect(wechatService.traceWaybill).toHaveBeenCalledWith(
      expect.objectContaining({
        waybill_id: 'SF102',
      }),
      'wx92924e25093f8f18',
    );
  });

  it('returns supported=false cleanly when non-owner requests trace token', async () => {
    const { prisma, wechatService, service } = createMocks();
    prisma.order.findUnique.mockResolvedValue({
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

    const result = await service.getTraceTokenForFreshOrder(
      'order-fresh-3',
      'other-user',
    );
    expect(result.supported).toBe(false);
    expect(result.reason).toContain('仅下单本人微信');
    expect(wechatService.traceWaybill).not.toHaveBeenCalled();
  });

  it('throws NotFoundException when order does not exist', async () => {
    const { prisma, service } = createMocks();
    prisma.order.findUnique.mockResolvedValue(null);

    await expect(
      service.getTraceTokenForFreshOrder('missing-id', 'cust-1'),
    ).rejects.toThrow(NotFoundException);
  });

  it('falls back to default public HTTPS image when cover URL has port or localhost', () => {
    const { service } = createMocks();
    expect(service.normalizeGoodsImgUrl('http://localhost:3011/a.png')).toBe(
      'https://img.sevenkitchen.cloud/share/share-default.png',
    );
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
});
