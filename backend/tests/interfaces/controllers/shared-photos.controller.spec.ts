import { SharedPhotosController } from '../../../src/interfaces/controllers/shared-photos.controller';

describe('SharedPhotosController.getSharedPhotos', () => {
  it('合并多锅备餐图时按 URL 去重，且兼容其中一锅未重复传图的情况', async () => {
    const prisma = {
      photoShareToken: {
        findUnique: jest.fn().mockResolvedValue({
          token: 'tok-1',
          orderId: 'order-1',
          expiresAt: new Date(Date.now() + 60_000),
        }),
      },
      orderItem: {
        findMany: jest.fn().mockResolvedValue([{ id: 'item-1' }]),
      },
      packagingUnit: {
        findMany: jest.fn().mockResolvedValue([
          {
            photosRaw: ['https://img/p1.jpg', 'https://img/p2.jpg'],
            photosCooked: [],
            photosPortioned: [],
            createdAt: new Date('2026-12-04T09:00:00Z'),
          },
          {
            photosRaw: ['https://img/p2.jpg'],
            photosCooked: [],
            photosPortioned: [],
            createdAt: new Date('2026-12-04T09:05:00Z'),
          },
          {
            photosRaw: [],
            photosCooked: [],
            photosPortioned: [],
            createdAt: new Date('2026-12-04T09:06:00Z'),
          },
        ]),
      },
    };

    const controller = new SharedPhotosController(prisma as any);
    const result = await controller.getSharedPhotos('tok-1');

    expect(result.code).toBe(0);
    expect(result.data?.photos).toEqual([
      'https://img/p1.jpg',
      'https://img/p2.jpg',
    ]);
  });
});
