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

  it('upload-image 伪造 MIME 的假图片返回 400', async () => {
    await expect(
      controller.uploadImage({
        buffer: Buffer.from('not-a-real-png-file'),
        originalname: 'evil.pdf',
        mimetype: 'image/png',
        size: 19,
      } as any),
    ).rejects.toThrow(BadRequestException);
    expect(cosService.uploadImage).not.toHaveBeenCalled();
  });

  it('upload-image 合法图片调用 COS 并返回 { url, key }（使用魔数校验后的安全扩展名）', async () => {
    const validPng = Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      Buffer.from('0000IHDR'),
    ]);
    const res = await controller.uploadImage({
      buffer: validPng,
      originalname: 'front.png',
      mimetype: 'image/png',
      size: validPng.length,
    } as any);
    expect(cosService.uploadImage).toHaveBeenCalledWith(
      expect.anything(),
      'proposal-image.png',
      'ingredient-proposals',
    );
    expect(res.data).toEqual({
      url: 'https://cdn.example.com/a.png',
      key: 'k1',
    });
  });
});
