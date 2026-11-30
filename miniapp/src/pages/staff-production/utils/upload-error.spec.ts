import { describe, expect, it } from 'vitest';
import { resolveUploadErrorMessage } from './upload-error';

describe('上传失败提示', () => {
  it('4xx 带后端中文原因时，直接把原因给员工看', () => {
    expect(
      resolveUploadErrorMessage(
        400,
        JSON.stringify({
          code: 400,
          message: '备料照片最多 5 张，已经上传 5 张',
        })
      )
    ).toBe('备料照片最多 5 张，已经上传 5 张');
  });

  it('后端把响应体给成对象时也能取到原因', () => {
    expect(
      resolveUploadErrorMessage(400, {
        code: 400,
        message: '每次最多上传 5 张照片，本次 6 张',
      })
    ).toBe('每次最多上传 5 张照片，本次 6 张');
  });

  it('4xx 但响应体不是 JSON 时，退回状态码', () => {
    expect(resolveUploadErrorMessage(400, 'Bad Request')).toBe(
      '上传失败: 400'
    );
  });

  it('5xx 不透出正文，避免把服务端内部信息显示给员工', () => {
    expect(
      resolveUploadErrorMessage(
        500,
        JSON.stringify({ code: 500, message: 'Total photos cannot exceed 3' })
      )
    ).toBe('上传失败: 500');
  });

  it('没有状态码时用兜底文案', () => {
    expect(resolveUploadErrorMessage(0, '')).toBe('上传失败');
  });
});
