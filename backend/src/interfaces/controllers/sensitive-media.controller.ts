import {
  Controller,
  Get,
  Head,
  NotFoundException,
  Param,
  Req,
  Res,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { Readable } from 'node:stream';
import { TencentCosService } from '../../infrastructure/services/tencent-cos.service';

/**
 * 敏感附件媒体代理（2026-10-19 P0）。
 *
 * 前端 <image>/微信文档查看器不能带 Authorization，
 * 所以用后端签发的不透明 token 作为短期能力凭证；
 * token 只映射到服务端 COS key，不暴露 key 本身。
 *
 * 这是**无 AuthGuard** 的公开路由，安全性由随机 token + 过期时间保证。
 */
@Controller('api/v1/media')
export class SensitiveMediaController {
  constructor(private readonly cosService: TencentCosService) {}

  @Head('sensitive/:token')
  async headSensitiveMedia(
    @Param('token') token: string,
    @Req() req: Request,
    @Res() res: Response,
  ): Promise<void> {
    await this.serveSensitiveMedia(token, req, res, true);
  }

  @Get('sensitive/:token')
  async getSensitiveMedia(
    @Param('token') token: string,
    @Req() req: Request,
    @Res() res: Response,
  ): Promise<void> {
    await this.serveSensitiveMedia(token, req, res, false);
  }

  private async serveSensitiveMedia(
    token: string,
    req: Request,
    res: Response,
    isHead: boolean,
  ): Promise<void> {
    const key = this.cosService.resolveMediaToken(token);
    if (!key) {
      throw new NotFoundException('附件不存在或已过期');
    }

    const rangeHeader = req?.headers?.range;
    const isVideo = /\.(mp4|mov|m4v|webm)$/i.test(key);
    if (
      (isHead || isVideo || rangeHeader) &&
      typeof this.cosService.getSignedUrl === 'function'
    ) {
      const signedUrl = await this.cosService.getSignedUrl(key, 300);
      if (signedUrl) {
        const headers: Record<string, string> = {};
        if (typeof rangeHeader === 'string' && /^bytes=\d*-\d*$/i.test(rangeHeader.trim())) {
          headers.Range = rangeHeader.trim();
        }
        const upstream = await fetch(signedUrl, {
          method: isHead ? 'HEAD' : 'GET',
          headers,
          redirect: 'error',
          signal: AbortSignal.timeout(30_000),
        });
        const contentType =
          guessContentType(key) ||
          upstream.headers.get('content-type') ||
          'application/octet-stream';
        res.setHeader('Content-Type', contentType);
        res.setHeader('Cache-Control', 'private, max-age=300');
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('Accept-Ranges', 'bytes');
        const contentRange = upstream.headers.get('content-range');
        if (contentRange) res.setHeader('Content-Range', contentRange);
        const contentLength = upstream.headers.get('content-length');
        if (contentLength) res.setHeader('Content-Length', contentLength);
        if (isHead || upstream.status === 416) {
          res.status(upstream.status).end();
          return;
        }
        if (upstream.ok && upstream.body) {
          res.status(upstream.status);
          const stream = Readable.fromWeb(upstream.body as any);
          await new Promise<void>((resolve) => {
            stream.on('error', () => {
              if (!res.writableEnded) res.end();
              resolve();
            });
            res.on('close', () => {
              stream.destroy();
              resolve();
            });
            stream.on('end', () => resolve());
            stream.pipe(res);
          });
          return;
        }
      }
    }

    const object = await this.cosService.getObjectBuffer(key);
    const contentType =
      object.contentType || guessContentType(key) || 'application/octet-stream';
    res.setHeader('Content-Type', contentType);
    res.setHeader('Cache-Control', 'private, max-age=300');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Accept-Ranges', 'bytes');
    res.send(object.buffer);
  }
}

function guessContentType(key: string): string {
  const ext = key.split('.').pop()?.toLowerCase();
  const map: Record<string, string> = {
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    png: 'image/png',
    gif: 'image/gif',
    webp: 'image/webp',
    heic: 'image/heic',
    heif: 'image/heif',
    pdf: 'application/pdf',
    doc: 'application/msword',
    docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    xls: 'application/vnd.ms-excel',
    xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    mp4: 'video/mp4',
    mov: 'video/quicktime',
    m4v: 'video/x-m4v',
    webm: 'video/webm',
  };
  return map[ext || ''] || '';
}
