/**
 * 上传失败时给员工看什么。
 *
 * 后端会把「为什么失败」写在响应体里（例如“备料照片最多 5 张，已经上传 5 张”），
 * 但上传接口返回 4xx/5xx 时，页面以前只显示「上传失败: 500」，
 * 员工看不出是张数到了上限，只能反复重试。
 *
 * 只透出 4xx 的 message：那是后端明确写给用户看的校验提示；
 * 5xx 属于服务端异常，正文可能夹着内部信息，统一收成「上传失败: 500」。
 */
export function resolveUploadErrorMessage(
  statusCode: number,
  rawBody: unknown,
  fallback = '上传失败'
): string {
  const isClientError =
    Number.isFinite(statusCode) && statusCode >= 400 && statusCode < 500;

  if (isClientError) {
    const message = readMessage(rawBody);
    if (message) return message;
  }

  if (Number.isFinite(statusCode) && statusCode >= 400) {
    return `${fallback}: ${statusCode}`;
  }

  return fallback;
}

function readMessage(rawBody: unknown): string {
  if (rawBody == null || rawBody === '') return '';

  if (typeof rawBody === 'object') {
    const message = (rawBody as { message?: unknown }).message;
    return typeof message === 'string' ? message.trim() : '';
  }

  if (typeof rawBody !== 'string') return '';

  try {
    const parsed = JSON.parse(rawBody) as { message?: unknown };
    return typeof parsed?.message === 'string' ? parsed.message.trim() : '';
  } catch {
    return '';
  }
}
