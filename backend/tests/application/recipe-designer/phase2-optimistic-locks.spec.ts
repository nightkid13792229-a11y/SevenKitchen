import { ConflictException } from '@nestjs/common';
import { RecipeDesignerService } from '../../../src/application/recipe-designer/recipe-designer.service';

describe('Phase 2 recipe designer optimistic concurrency locks', () => {
  const adminAccess = { userId: 'admin-1', role: 'ADMIN' as const };

  it('rejects stale updateDraftProductionSteps when expectedContentRevision mismatches', async () => {
    const prisma: any = {
      designRecipe: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'draft-1',
          status: 'DRAFT',
          contentRevision: 5,
          seriesId: 'series-1',
          series: { id: 'series-1', createdBy: 'admin-1', designMode: 'CATALOG' },
        }),
        update: jest.fn(),
      },
      user: { findMany: jest.fn().mockResolvedValue([{ id: 'admin-1' }]) },
    };
    const service = new RecipeDesignerService(prisma, {} as any);
    jest
      .spyOn(service as any, 'assertDraftEditableByUser')
      .mockResolvedValue({ id: 'draft-1', contentRevision: 5 });

    await expect(
      service.updateDraftProductionSteps(
        'draft-1',
        {
          steps: [{ sortOrder: 1, instruction: '切碎拌匀' }],
          expectedContentRevision: 4,
        },
        adminAccess,
      ),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(prisma.designRecipe.update).not.toHaveBeenCalled();
  });

  it('allows updateDraftProductionSteps when expectedContentRevision matches and returns new revision', async () => {
    const prisma: any = {
      designRecipe: {
        update: jest.fn().mockResolvedValue({ contentRevision: 6 }),
      },
    };
    const service = new RecipeDesignerService(prisma, {} as any);
    jest
      .spyOn(service as any, 'assertDraftEditableByUser')
      .mockResolvedValue({ id: 'draft-1', contentRevision: 5 });

    const res = await service.updateDraftProductionSteps(
      'draft-1',
      {
        steps: [{ sortOrder: 1, instruction: '去油打碎拌匀' }],
        expectedContentRevision: 5,
      },
      adminAccess,
    );
    expect(res.contentRevision).toBe(6);
    expect(res.productionSteps).toHaveLength(1);
  });

  it('rejects stale renameSeries when series updatedAt is newer than expectedUpdatedAt', async () => {
    const prisma: any = {
      recipeSeries: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'series-1',
          name: '燕麦鳕鱼猪肉',
          status: 'ACTIVE',
          businessStatus: 'DRAFT',
          designMode: 'CATALOG',
          deletedAt: null,
          createdBy: 'admin-1',
          updatedAt: new Date('2026-12-28T12:10:00.000Z'),
        }),
      },
      user: { findMany: jest.fn().mockResolvedValue([{ id: 'admin-1' }]) },
    };
    const service = new RecipeDesignerService(prisma, {} as any);

    await expect(
      service.renameSeries(
        'series-1',
        {
          name: '南瓜鸡胸红薯',
          expectedUpdatedAt: '2026-12-28T12:00:00.000Z',
        },
        adminAccess,
      ),
    ).rejects.toBeInstanceOf(ConflictException);
  });
});
