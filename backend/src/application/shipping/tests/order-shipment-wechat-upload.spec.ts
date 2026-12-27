import { OrderStatus } from '../../../domain/order';
import { OrderShipmentService } from '../order-shipment.service';

describe('OrderShipmentService WeChat shipping upload history logging', () => {
  it('appends WECHAT_SHIPPING_UPLOAD history when merged shipment upload succeeds', async () => {
    const historyCreate = jest.fn().mockResolvedValue({});
    const prismaMock = {
      order: {
        findUnique: jest.fn().mockResolvedValue({ status: OrderStatus.SHIPPED }),
      },
      orderStatusHistory: {
        create: historyCreate,
      },
    } as any;

    const wechatUploadMock = {
      uploadForOrder: jest.fn().mockResolvedValue({
        success: true,
        message: '微信发货信息已上传',
      }),
    } as any;

    const service = new OrderShipmentService(
      prismaMock,
      {} as any,
      undefined,
      wechatUploadMock,
    );

    await (service as any).uploadWechatSafely('order-1', 'admin-1');

    expect(historyCreate).toHaveBeenCalledWith({
      data: expect.objectContaining({
        orderId: 'order-1',
        fromStatus: OrderStatus.SHIPPED,
        toStatus: OrderStatus.SHIPPED,
        actor: 'admin',
        actorId: 'admin-1',
        metadata: {
          event: 'WECHAT_SHIPPING_UPLOAD',
          success: true,
          skipped: false,
          message: '微信发货信息已上传',
        },
      }),
    });
  });

  it('appends failed WECHAT_SHIPPING_UPLOAD history and does not throw when upload errors', async () => {
    const historyCreate = jest.fn().mockResolvedValue({});
    const prismaMock = {
      order: {
        findUnique: jest.fn().mockResolvedValue({ status: OrderStatus.SHIPPED }),
      },
      orderStatusHistory: {
        create: historyCreate,
      },
    } as any;

    const wechatUploadMock = {
      uploadForOrder: jest
        .fn()
        .mockRejectedValue(new Error('WeChat shipping upload failed: 40001')),
    } as any;

    const service = new OrderShipmentService(
      prismaMock,
      {} as any,
      undefined,
      wechatUploadMock,
    );

    await expect(
      (service as any).uploadWechatSafely('order-2', null),
    ).resolves.toBeUndefined();

    expect(historyCreate).toHaveBeenCalledWith({
      data: expect.objectContaining({
        orderId: 'order-2',
        metadata: {
          event: 'WECHAT_SHIPPING_UPLOAD',
          success: false,
          skipped: false,
          message: 'WeChat shipping upload failed: 40001',
        },
      }),
    });
  });
});
