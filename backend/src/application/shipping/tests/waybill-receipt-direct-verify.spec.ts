import { BadRequestException } from '@nestjs/common';
import { WaybillReceiptService } from '../waybill-receipt.service';

function createPrismaMock() {
  return {
    order: {
      findMany: jest.fn(),
      findUnique: jest.fn(),
    },
    supplementOrder: {
      findMany: jest.fn().mockResolvedValue([]),
    },
    orderShipmentPackage: {
      findMany: jest.fn().mockResolvedValue([]),
    },
    orderShipmentOrder: {
      findMany: jest.fn().mockResolvedValue([]),
    },
    waybillReceiptRecord: {
      create: jest.fn().mockResolvedValue({ id: 'rec-1' }),
      count: jest.fn().mockResolvedValue(0),
      findMany: jest.fn().mockResolvedValue([]),
    },
  } as any;
}

describe('WaybillReceiptService.verifyDirectReceipt (Gemini direct vision)', () => {
  it('saves MATCH record with address fingerprints without calling third-party vision model', async () => {
    const prisma = createPrismaMock();
    prisma.order.findMany
      // 1st call: loadOrderAddresses
      .mockResolvedValueOnce([
        {
          id: 'order-1',
          shippingAddressSnapshot: {
            recipientName: '乒乓',
            phone: '18583066999',
            region: {
              province: '四川省',
              city: '泸州市',
              district: '江阳区',
            },
            detail: '况场街道阳光江阳府13栋2单元302',
          },
        },
      ])
      // 2nd call: findTrackingOwner (no duplicate)
      .mockResolvedValueOnce([]);

    const callDeepSeekJson = jest.fn();
    const service = new WaybillReceiptService(
      prisma,
      {} as any,
      { callDeepSeekJson },
    );

    const result = await service.verifyDirectReceipt({
      orderIds: ['order-1'],
      userId: 'admin-1',
      imageUrl: 'https://img.sevenkitchen.cloud/shipping-waybill-receipts/demo.png',
      carrierCode: 'sf',
      trackingNumber: ' sf0209373740893 ',
      shippingFee: 14,
      recipientName: '乒乓',
      recipientPhoneMasked: '185****6999',
      recipientAddress: '四川省泸州市江阳区况场街道阳光江阳府13栋2单元302',
    });

    expect(callDeepSeekJson).not.toHaveBeenCalled();
    expect(result.checkId).toBe('rec-1');
    expect(result.match.status).toBe('match');
    expect(result.match.conflicts).toEqual([]);
    expect(result.receipt?.trackingNumber).toBe('SF0209373740893');

    const createArg = prisma.waybillReceiptRecord.create.mock.calls[0][0].data;
    expect(createArg.status).toBe('MATCH');
    expect(createArg.trackingNumber).toBe('SF0209373740893');
    expect(createArg.carrierCode).toBe('SF');
    expect(createArg.receipt.verifiedBy).toBe('GEMINI_DIRECT_VISION');
    expect(createArg.receipt.imageUrl).toBe(
      'https://img.sevenkitchen.cloud/shipping-waybill-receipts/demo.png',
    );
    expect(createArg.addressFingerprints['order-1']).toBeTruthy();
  });

  it('returns mismatch when phone tail disagrees', async () => {
    const prisma = createPrismaMock();
    prisma.order.findMany
      .mockResolvedValueOnce([
        {
          id: 'order-1',
          shippingAddressSnapshot: {
            recipientName: '乒乓',
            phone: '18583066999',
            region: {
              province: '四川省',
              city: '泸州市',
              district: '江阳区',
            },
            detail: '况场街道阳光江阳府13栋2单元302',
          },
        },
      ])
      .mockResolvedValueOnce([]);

    const service = new WaybillReceiptService(prisma, {} as any, {
      callDeepSeekJson: jest.fn(),
    });

    const result = await service.verifyDirectReceipt({
      orderIds: ['order-1'],
      userId: 'admin-1',
      trackingNumber: 'SF0209373740893',
      recipientName: '乒乓',
      recipientPhoneMasked: '185****1111',
      recipientAddress: '四川省泸州市江阳区况场街道阳光江阳府13栋2单元302',
    });

    expect(result.match.status).toBe('mismatch');
    expect(result.match.conflicts[0]).toEqual({
      field: 'phone',
      expected: '6999',
      actual: '1111',
    });
    expect(prisma.waybillReceiptRecord.create.mock.calls[0][0].data.status).toBe(
      'MISMATCH',
    );
  });

  it('returns duplicate when tracking number belongs to another order', async () => {
    const prisma = createPrismaMock();
    prisma.order.findMany
      .mockResolvedValueOnce([
        {
          id: 'order-1',
          shippingAddressSnapshot: {
            recipientName: '乒乓',
            phone: '18583066999',
            region: {
              province: '四川省',
              city: '泸州市',
              district: '江阳区',
            },
            detail: '况场街道阳光江阳府13栋2单元302',
          },
        },
      ])
      .mockResolvedValueOnce([{ id: 'order-other', orderNo: 'SK20261230-001' }]);

    const service = new WaybillReceiptService(prisma, {} as any, {
      callDeepSeekJson: jest.fn(),
    });

    const result = await service.verifyDirectReceipt({
      orderIds: ['order-1'],
      userId: 'admin-1',
      trackingNumber: 'SF0209373740893',
      recipientName: '乒乓',
      recipientPhoneMasked: '185****6999',
      recipientAddress: '四川省泸州市江阳区况场街道阳光江阳府13栋2单元302',
    });

    expect(result.match.status).toBe('duplicate');
    expect(result.match.duplicate).toEqual({
      kind: 'ORDER',
      label: 'SK20261230-001',
    });
  });

  it('rejects too-short tracking number', async () => {
    const prisma = createPrismaMock();
    const service = new WaybillReceiptService(prisma, {} as any, {
      callDeepSeekJson: jest.fn(),
    });

    await expect(
      service.verifyDirectReceipt({
        orderIds: ['order-1'],
        userId: 'admin-1',
        trackingNumber: '123',
      }),
    ).rejects.toThrow(BadRequestException);
  });
});
