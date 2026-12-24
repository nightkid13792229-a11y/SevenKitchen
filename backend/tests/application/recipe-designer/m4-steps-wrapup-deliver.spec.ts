import { BadRequestException } from '@nestjs/common';
import { OrderRecipeDesignService } from '../../../src/application/recipe-designer/order-recipe-design.service';

describe('OrderRecipeDesignService · stageAndDeliverOrderDesign', () => {
  function buildService(orderDesignSubmitService?: { submitOrderDesigns: jest.Mock }) {
    return new OrderRecipeDesignService(
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      orderDesignSubmitService as any,
    );
  }

  it('delivers single-slot ready order and requires manual reviewNote when non-compliant', async () => {
    const submitOrderDesigns = jest.fn().mockResolvedValue({
      orderId: 'CR-1',
      replayed: false,
    });
    const service = buildService({ submitOrderDesigns });
    const stageDraft = jest
      .spyOn(service, 'stageDraft')
      .mockRejectedValueOnce(
        new BadRequestException('配方未完全合规，请填写审核说明后再加入待提交'),
      )
      .mockResolvedValue({
        status: 'READY',
        recipeId: 'R-9001',
        readyCount: 1,
      } as any);
    jest
      .spyOn(service, 'getWorkspace')
      .mockResolvedValueOnce({
        orderId: 'CR-1',
        quantity: 1,
        readyCount: 1,
        orderStatus: 'DESIGNING',
        slots: [{ designId: 'slot-1', status: 'READY', stale: false }],
      } as any)
      .mockResolvedValueOnce({
        orderId: 'CR-2',
        quantity: 2,
        readyCount: 1,
        orderStatus: 'DESIGNING',
        slots: [
          { designId: 'slot-1', status: 'READY', stale: false },
          { designId: 'slot-2', status: 'EDITING', stale: false },
        ],
      } as any);

    await expect(
      service.stageAndDeliverOrderDesign('CR-1', 'slot-1', 'admin-1'),
    ).rejects.toThrow('请填写审核说明');
    expect(submitOrderDesigns).not.toHaveBeenCalled();

    const deliveredRes = await service.stageAndDeliverOrderDesign(
      'CR-1',
      'slot-1',
      'admin-1',
      { reviewNote: '肾病限制微调，已核对并确认交付' },
    );
    expect(deliveredRes.delivered).toBe(true);
    expect(stageDraft).toHaveBeenLastCalledWith(
      'CR-1',
      'slot-1',
      'admin-1',
      '肾病限制微调，已核对并确认交付',
    );
    expect(submitOrderDesigns).toHaveBeenCalledWith('CR-1', 'admin-1');

    const partialRes = await service.stageAndDeliverOrderDesign(
      'CR-2',
      'slot-1',
      'admin-1',
      { reviewNote: '确认第1份' },
    );
    expect(partialRes.delivered).toBe(false);
    expect(partialRes.readyCount).toBe(1);
    expect(partialRes.requiredCount).toBe(2);
  });

  it('stages only when deliver is explicitly false', async () => {
    const submitOrderDesigns = jest.fn();
    const service = buildService({ submitOrderDesigns });
    jest.spyOn(service, 'stageDraft').mockResolvedValue({
      status: 'READY',
      recipeId: 'R-9002',
      readyCount: 1,
    } as any);

    const res = await service.stageAndDeliverOrderDesign(
      'CR-3',
      'slot-1',
      'admin-1',
      { deliver: false },
    );

    expect(res.delivered).toBe(false);
    expect(res.readyCount).toBe(1);
    expect(submitOrderDesigns).not.toHaveBeenCalled();
  });
});
