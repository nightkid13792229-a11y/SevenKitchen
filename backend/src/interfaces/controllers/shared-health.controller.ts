import {
  Controller,
  Get,
  Header,
  Param,
  Req,
  Res,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import {
  ApiTags,
  ApiOperation,
  ApiResponse,
  ApiParam,
} from '@nestjs/swagger';
import { HealthShareService } from '../../application/health/health-share.service';

@ApiTags('Shared Health')
@Controller('api/v1/shared-health')
export class SharedHealthController {
  constructor(private readonly shareService: HealthShareService) {}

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
    const attachment = await this.shareService.resolveAttachmentSource(
      token,
      Number(index),
    );

    const upstream = await fetch(attachment.sourceUrl);
    if (!upstream.ok) {
      res.status(502).json({ code: 502, message: '附件读取失败', data: null });
      return;
    }

    const buffer = Buffer.from(await upstream.arrayBuffer());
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

    // 支持 iOS / 微信 <video> 播放必需的 HTTP 206 Byte-Range 分段响应
    const rangeHeader = req?.headers?.range;
    if (rangeHeader && /^bytes=/i.test(rangeHeader) && buffer.length > 0) {
      const [startStr, endStr] = rangeHeader.replace(/^bytes=/i, '').split('-');
      let start = startStr ? parseInt(startStr, 10) : 0;
      let end = endStr ? parseInt(endStr, 10) : buffer.length - 1;
      if (Number.isNaN(start) || start < 0) start = 0;
      if (Number.isNaN(end) || end >= buffer.length) end = buffer.length - 1;
      if (start <= end && start < buffer.length) {
        const chunk = buffer.subarray(start, end + 1);
        res.status(206);
        res.setHeader('Content-Range', `bytes ${start}-${end}/${buffer.length}`);
        res.setHeader('Content-Length', String(chunk.length));
        res.end(chunk);
        return;
      }
    }

    res.setHeader('Content-Length', String(buffer.length));
    res.end(buffer);
  }
}
