import { BadRequestException } from '@nestjs/common';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { IngredientProposalController } from '../../../src/interfaces/controllers/ingredient-proposal.controller';
import { AdminGuard, StaffGuard } from '../../../src/interfaces/guards/role.guard';

describe('IngredientProposalController RBAC & upload-image', () => {
  const cosService = {
    uploadImage: jest
      .fn()
      .mockResolvedValue({ url: 'https://cdn.example.com/a.png', key: 'k1' }),
  };
  const proposalService = {} as any;
  const controller = new IngredientProposalController(
    proposalService,
    cosService as any,
  );

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('类级别挂 StaffGuard，approve / batchApprove / reject 挂 AdminGuard', () => {
    expect(
      Reflect.getMetadata(GUARDS_METADATA, IngredientProposalController),
    ).toContain(StaffGuard);
    for (const method of ['approve', 'batchApprove', 'reject'] as const) {
      expect(
        Reflect.getMetadata(
          GUARDS_METADATA,
          IngredientProposalController.prototype[method],
        ),
      ).toContain(AdminGuard);
    }
  });

  it('upload-image 缺文件返回 400（绝不 500 崩溃）', async () => {
    await expect(controller.uploadImage(undefined)).rejects.toThrow(
      BadRequestException,
    );
    expect(cosService.uploadImage).not.toHaveBeenCalled();
  });

  it('upload-image 非法 MIME 返回 400', async () => {
    await expect(
      controller.uploadImage({
        buffer: Buffer.from('hello'),
        originalname: 'bad.txt',
        mimetype: 'text/plain',
        size: 5,
      } as any),
    ).rejects.toThrow(BadRequestException);
    expect(cosService.uploadImage).not.toHaveBeenCalled();
  });

  it('upload-image 合法图片调用 COS 并返回 { url, key }', async () => {
    const res = await controller.uploadImage({
      buffer: Buffer.from('pngbytes'),
      originalname: 'front.png',
      mimetype: 'image/png',
      size: 8,
    } as any);
    expect(cosService.uploadImage).toHaveBeenCalledWith(
      expect.anything(),
      'front.png',
      'ingredient-proposals',
    );
    expect(res.data).toEqual({
      url: 'https://cdn.example.com/a.png',
      key: 'k1',
    });
  });
});
