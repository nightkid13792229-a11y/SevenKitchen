import {
  Controller,
  Get,
  Head,
  Header,
  Optional,
  Param,
  Req,
  Res,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { Readable } from 'node:stream';
import {
  ApiTags,
  ApiOperation,
  ApiResponse,
  ApiParam,
} from '@nestjs/swagger';
import { HealthShareService } from '../../application/health/health-share.service';
import { TencentCosService } from '../../infrastructure/services/tencent-cos.service';

function isSafeAttachmentFetchUrl(
  rawUrl: string,
  cosService?: TencentCosService,
): boolean {
  const value = String(rawUrl || '').trim();
  if (!value) return false;
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:') return false;
  const host = parsed.hostname.toLowerCase();
  const isPrivateOrLocal =
    host === 'localhost' ||
    host === '::1' ||
    host === '[::1]' ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    /^127\./.test(host) ||
    /^10\./.test(host) ||
    /^169\.254\./.test(host) ||
    /^192\.168\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
    /^0\./.test(host);
  if (isPrivateOrLocal) return false;
  if (
    typeof cosService?.hasBucketConfig === 'function' &&
    cosService.hasBucketConfig() &&
    typeof cosService?.isOwnedAssetUrl === 'function'
  ) {
    return cosService.isOwnedAssetUrl(value);
  }
  return true;
}

function parseSingleByteRange(
  rangeHeader: string,
  totalLength: number,
): { start: number; end: number } | 'unsatisfiable' | null {
  const match = String(rangeHeader || '')
    .trim()
    .match(/^bytes=(\d*)-(\d*)$/i);
  if (!match || totalLength <= 0) return null;
  const [, startStr, endStr] = match;
  if (!startStr && !endStr) return null;

  if (!startStr && endStr) {
    // Suffix range: bytes=-500 -> last 500 bytes
    const suffix = parseInt(endStr, 10);
    if (!Number.isFinite(suffix) || suffix <= 0) return 'unsatisfiable';
    const start = Math.max(0, totalLength - suffix);
    return { start, end: totalLength - 1 };
  }

  const start = parseInt(startStr, 10);
  const end = endStr ? Math.min(totalLength - 1, parseInt(endStr, 10)) : totalLength - 1;
  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start >= totalLength || start > end) {
    return 'unsatisfiable';
  }
  return { start, end };
}

@ApiTags('Shared Health')
@Controller('api/v1/shared-health')
export class SharedHealthController {
  constructor(
    private readonly shareService: HealthShareService,
    @Optional() private readonly cosService?: TencentCosService,
  ) {}

  @Get(':token')
  @ApiOperation({ summary: 'Read a shared health summary by token (no login)' })
  @ApiParam({ name: 'token', description: 'Share token' })
  @ApiResponse({ status: 200, description: 'Snapshot retrieved successfully' })
  @ApiResponse({ status: 410, description: 'Share has been stopped' })
  async getSharedHealth(@Param('token') token: string) {
    const data = await this.shareService.getPublicShare(token);
    return {
      code: 0,
      message: 'success',
      data,
    };
  }

  @Head(':token/attachment/:index')
  @Header('Cache-Control', 'private, no-store')
  @ApiOperation({ summary: 'Read shared attachment metadata headers' })
  @ApiParam({ name: 'token', description: 'Share token' })
  @ApiParam({ name: 'index', description: 'Attachment index in the snapshot' })
  async headSharedAttachment(
    @Param('token') token: string,
    @Param('index') index: string,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    await this.streamSharedAttachment(token, index, req, res, true);
  }

  @Get(':token/attachment/:index')
  @Header('Cache-Control', 'private, no-store')
  @ApiOperation({ summary: 'Stream a shared report or symptom video attachment by token' })
  @ApiParam({ name: 'token', description: 'Share token' })
  @ApiParam({ name: 'index', description: 'Attachment index in the snapshot' })
  async getSharedAttachment(
    @Param('token') token: string,
    @Param('index') index: string,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    await this.streamSharedAttachment(token, index, req, res, false);
  }

  private async streamSharedAttachment(
    token: string,
    index: string,
    req: Request,
    res: Response,
    isHead: boolean,
  ) {
    const attachment = await this.shareService.resolveAttachmentSource(
      token,
      Number(index),
    );

    if (!isSafeAttachmentFetchUrl(attachment.sourceUrl, this.cosService)) {
      res.status(403).json({ code: 403, message: '不支持的附件来源', data: null });
      return;
    }

    const rawRangeHeader = typeof req?.headers?.range === 'string'
      ? req.headers.range.trim()
      : '';
    const validRangeHeader =
      rawRangeHeader && /^bytes=\d*-\d*$/i.test(rawRangeHeader)
        ? rawRangeHeader
        : '';

    const forwardHeaders: Record<string, string> = {};
    if (!isHead && validRangeHeader) {
      forwardHeaders.Range = validRangeHeader;
    }

    let upstream: globalThis.Response;
    try {
      upstream = await fetch(attachment.sourceUrl, {
        method: isHead ? 'HEAD' : 'GET',
        headers: forwardHeaders,
        redirect: 'error',
        signal: AbortSignal.timeout(30_000),
      });
    } catch {
      res.status(502).json({ code: 502, message: '附件读取超时或失败', data: null });
      return;
    }

    const docContentTypes: Record<string, string> = {
      pdf: 'application/pdf',
      doc: 'application/msword',
      docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      xls: 'application/vnd.ms-excel',
      xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    };
    const fileType = attachment.fileType || 'image';
    const cleanSource = String(attachment.sourceUrl || '').split('?')[0].toLowerCase();
    const videoMime = cleanSource.endsWith('.mov')
      ? 'video/quicktime'
      : cleanSource.endsWith('.webm')
        ? 'video/webm'
        : cleanSource.endsWith('.m4v')
          ? 'video/x-m4v'
          : 'video/mp4';
    const contentType =
      (fileType === 'video' ? videoMime : docContentTypes[fileType]) ||
      upstream.headers.get('content-type') ||
      'application/octet-stream';

    res.setHeader('Content-Type', contentType);
    res.setHeader('Accept-Ranges', 'bytes');
    const defaultName =
      fileType === 'video'
        ? 'symptom-video.mp4'
        : fileType !== 'image'
          ? `report.${fileType}`
          : 'report';
    const filename = encodeURIComponent(attachment.name || defaultName);
    res.setHeader(
      'Content-Disposition',
      `inline; filename*=UTF-8''${filename}`,
    );

    if (upstream.status === 416) {
      const contentRange = upstream.headers.get('content-range');
      if (contentRange) res.setHeader('Content-Range', contentRange);
      res.status(416).end();
      return;
    }

    if (!upstream.ok) {
      res.status(502).json({ code: 502, message: '附件读取失败', data: null });
      return;
    }

    const upstreamContentLength = upstream.headers.get('content-length');
    const upstreamContentRange = upstream.headers.get('content-range');

    if (isHead) {
      if (upstreamContentLength) {
        res.setHeader('Content-Length', upstreamContentLength);
      }
      res.status(200).end();
      return;
    }

    // 优先直接流式透传上游 206 / 200 响应，避免 30MB 视频整文件载入 Node 内存导致 OOM
    if (upstream.body && (upstream.status === 206 || !validRangeHeader)) {
      if (upstream.status === 206) {
        res.status(206);
        if (upstreamContentRange) {
          res.setHeader('Content-Range', upstreamContentRange);
        }
      }
      if (upstreamContentLength) {
        res.setHeader('Content-Length', upstreamContentLength);
      }
      const nodeStream = Readable.fromWeb(upstream.body as any);
      await new Promise<void>((resolve) => {
        nodeStream.on('error', () => {
          if (!res.writableEnded) res.end();
          resolve();
        });
        if (typeof res.on === 'function') {
          res.on('close', () => {
            nodeStream.destroy();
            resolve();
          });
        }
        nodeStream.on('end', () => resolve());
        nodeStream.pipe(res);
      });
      return;
    }

    // 兜底：当上游不支持 Range 或测试桩未提供流式 body 时，按 RFC 7233 准确切片并处理 416
    const buffer = Buffer.from(await upstream.arrayBuffer());
    if (validRangeHeader && buffer.length > 0) {
      const parsed = parseSingleByteRange(validRangeHeader, buffer.length);
      if (parsed === 'unsatisfiable') {
        res.setHeader('Content-Range', `bytes */${buffer.length}`);
        res.status(416).end();
        return;
      }
      if (parsed) {
        const chunk = buffer.subarray(parsed.start, parsed.end + 1);
        res.status(206);
        res.setHeader(
          'Content-Range',
          `bytes ${parsed.start}-${parsed.end}/${buffer.length}`,
        );
        res.setHeader('Content-Length', String(chunk.length));
        res.end(chunk);
        return;
      }
    }

    res.setHeader('Content-Length', String(buffer.length));
    res.end(buffer);
  }
}
