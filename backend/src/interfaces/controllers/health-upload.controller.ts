/**
 * Health Upload Controller
 * Handles image uploads for health record attachments
 */

import {
  Controller,
  Post,
  Delete,
  Body,
  UseGuards,
  UseInterceptors,
  UploadedFile,
  BadRequestException,
  Optional,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiTags,
  ApiOperation,
  ApiResponse,
  ApiSecurity,
  ApiConsumes,
  ApiBody,
} from '@nestjs/swagger';
import { TencentCosService } from '../../infrastructure/services/tencent-cos.service';
import {
  HealthReportExtractionService,
} from '../../application/health/health-report-extraction.service';
import { HealthService } from '../../application/health/health.service';
import { ApiResponseDto } from '../dto/common/response.dto';
import { AuthGuard } from '../auth';
import { resolveHealthUploadErrorMessage } from './health-upload-error';

const ALLOWED_HEALTH_UPLOAD_MIME_TYPES = [
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/gif',
  'image/webp',
  'image/heic',
  'image/heif',
  'application/pdf',
  // Word：.docx（mammoth）与老版 .doc（word-extractor，2026-10-19）
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/msword',
  // Excel：.xlsx 与老版 .xls（2026-12-15）
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-excel',
  // 症状短视频（2026-12-26）：mp4 / mov / m4v / webm
  'video/mp4',
  'video/quicktime',
  'video/x-m4v',
  'video/webm',
];

const ALLOWED_HEALTH_UPLOAD_EXTENSIONS = [
  '.jpg',
  '.jpeg',
  '.png',
  '.gif',
  '.webp',
  '.heic',
  '.heif',
  '.pdf',
  '.docx',
  '.doc',
  '.xlsx',
  '.xls',
  '.mp4',
  '.mov',
  '.m4v',
  '.webm',
];

function isHealthVideoUpload(
  file: Express.Multer.File,
  originalFilename?: string,
): boolean {
  if (String(file?.mimetype || '').toLowerCase().startsWith('video/')) {
    return true;
  }
  const normalized = resolveHealthUploadFilename(file, originalFilename)
    .split('?')[0]
    .toLowerCase();
  return ['.mp4', '.mov', '.m4v', '.webm'].some((ext) =>
    normalized.endsWith(ext),
  );
}

function resolveHealthUploadFilename(
  file: Express.Multer.File,
  originalFilename?: string,
): string {
  const explicit = String(originalFilename || '').trim();
  if (explicit && /\.[a-z0-9]{2,6}$/i.test(explicit)) {
    return explicit;
  }
  return file.originalname || explicit || 'upload.bin';
}

function hasAllowedHealthUploadType(
  file: Express.Multer.File,
  originalFilename?: string,
) {
  if (ALLOWED_HEALTH_UPLOAD_MIME_TYPES.includes(file.mimetype)) {
    return true;
  }

  const normalizedName = resolveHealthUploadFilename(file, originalFilename)
    .split('?')[0]
    .toLowerCase();
  return ALLOWED_HEALTH_UPLOAD_EXTENSIONS.some((extension) =>
    normalizedName.endsWith(extension),
  );
}

@ApiTags('Health Uploads')
@Controller('api/v1/health')
@UseGuards(AuthGuard)
export class HealthUploadController {
  constructor(
    private readonly cosService: TencentCosService,
    private readonly healthReportExtractionService: HealthReportExtractionService,
    @Optional() private readonly healthService?: HealthService,
  ) {}

  @Post('upload-image')
  @ApiOperation({ summary: 'Upload health record image or PDF' })
  @ApiSecurity('X-Customer-Id')
  @ApiConsumes('multipart/form-data')
  @ApiResponse({
    status: 201,
    description: 'File uploaded successfully',
    schema: {
      type: 'object',
      properties: {
        code: { type: 'number', example: 0 },
        message: { type: 'string' },
        data: {
          type: 'object',
          properties: {
            url: { type: 'string', description: 'File URL' },
            key: { type: 'string', description: 'COS object key' },
          },
        },
      },
    },
  })
  @UseInterceptors(
    FileInterceptor('file', { limits: { fileSize: 30 * 1024 * 1024 } }),
  )
  async uploadHealthImage(
    @UploadedFile() file: Express.Multer.File,
    @Body('originalFilename') originalFilename?: string,
  ) {
    if (!file) {
      throw new BadRequestException('No file uploaded');
    }

    // Validate file size: 30MB for short symptom videos, 25MB for high-res images & multi-page PDFs
    const isVideo = isHealthVideoUpload(file, originalFilename);
    const maxSize = (isVideo ? 30 : 25) * 1024 * 1024;
    if (file.size > maxSize) {
      throw new BadRequestException(
        isVideo
          ? 'File size exceeds 30MB limit'
          : 'File size exceeds 25MB limit',
      );
    }

    // Validate file type (images + PDF + Word + Excel + short videos)
    if (!hasAllowedHealthUploadType(file, originalFilename)) {
      throw new BadRequestException(
        'Invalid file type. Only JPG, PNG, GIF, WEBP, HEIC, HEIF, PDF, DOC, DOCX, XLS, XLSX, MP4, MOV, M4V, and WEBM are allowed',
      );
    }

    try {
      const filename = resolveHealthUploadFilename(file, originalFilename);
      const result = await this.cosService.uploadImage(
        file,
        filename,
        'allergy-records',
      );
      return ApiResponseDto.success(result);
    } catch (error) {
      console.error('[HealthUpload] Upload failed:', error);
      throw new BadRequestException(
        resolveHealthUploadErrorMessage(error, 'Failed to upload file'),
      );
    }
  }

  @Delete('attachments')
  @ApiOperation({ summary: '删除过敏记录附件' })
  @ApiSecurity('X-Customer-Id')
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        key: {
          type: 'string',
          description: 'COS文件Key',
          example: 'allergy-records/1234567890-abc123.pdf',
        },
      },
      required: ['key'],
    },
  })
  @ApiResponse({
    status: 200,
    description: '文件删除成功',
  })
  async deleteAllergyAttachment(
    @Body() dto: { key: string },
  ): Promise<ApiResponseDto<any>> {
    if (!dto.key) {
      throw new BadRequestException('缺少文件Key');
    }

    console.log('[HealthUpload] Deleting allergy attachment:', dto.key);

    try {
      if (this.healthService) {
        const res =
          await this.healthService.cleanupUnreferencedHealthAttachments(
            [dto.key],
            ['allergy-records/', 'vaccine-books/', 'custom-recipe-attachments/'],
          );
        return ApiResponseDto.success(res, '删除成功');
      }
      await this.cosService.deleteImage(dto.key);
      return ApiResponseDto.success(null, '删除成功');
    } catch (error) {
      console.error(
        '[HealthUpload] Failed to delete allergy attachment:',
        error,
      );
      throw new BadRequestException('删除失败，请重试');
    }
  }

  /**
   * 过敏原检测报告识别（AI）
   *
   * 流程：先调 upload-image 拿到 url，再带上 url 调这里。
   * 返回的过敏原**只是候选**，必须由顾客确认后才写入档案 ——
   * 识别结果不得直接落库（与决策 5/9 一致）。
   *
   * 失败时的处理：抛错，前端降级为手工填写（老板定的 A2），不阻断建档。
   */
  @Post('extract-report')
  @ApiOperation({ summary: '识别狗狗过敏原检测报告，提取过敏原与病史' })
  @ApiSecurity('X-Customer-Id')
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        documentType: {
          type: 'string',
          enum: [
            'AUTO',
            'ALLERGY_REPORT',
            'CHECKUP_REPORT',
            'VACCINE_BOOK',
            'MEDICAL_RECORD',
            'ANTIBODY_REPORT',
            'GENETIC_REPORT',
          ],
          description:
            '识别哪类文档；缺省按过敏报告处理（保持旧行为）。2026-10-01 第六期从过敏报告扩到体检报告与疫苗本，再加病历。AUTO = 由系统判断文档类型（2026-10-01）：不指定类型，由 AI 判断后按对应字段结构返回，返回结果里的 documentType 是判断出的真实类型。ANTIBODY_REPORT = 犬抗体检测报告（2026-10-19 第五类）：只回一条草稿（检测日期 / 检的是哪一项 / 结果 / 原始数值与单位）。',
        },
        imageUrl: {
          type: 'string',
          description: 'upload-image 返回的文件地址',
        },
        originalFilename: { type: 'string' },
      },
      required: ['imageUrl'],
    },
  })
  @ApiResponse({ status: 201, description: '识别成功，返回候选过敏原' })
  async extractHealthReport(
    @Body()
    dto: {
      imageUrl: string;
      originalFilename?: string;
      documentType?: string;
    },
  ): Promise<ApiResponseDto<any>> {
    const result = await this.healthReportExtractionService.extractFromReport({
      imageUrl: dto?.imageUrl,
      originalFilename: dto?.originalFilename,
      documentType: dto?.documentType,
    });

    return ApiResponseDto.success(result);
  }

  @Post('extract-text')
  @ApiOperation({ summary: '从微信聊天文字中提取病历或体检草稿' })
  @ApiSecurity('X-Customer-Id')
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        text: { type: 'string', description: '复制的医生沟通或检查结果文字' },
        documentType: {
          type: 'string',
          enum: ['AUTO', 'MEDICAL_RECORD', 'CHECKUP_REPORT', 'GENETIC_REPORT'],
        },
      },
      required: ['text'],
    },
  })
  async extractHealthText(
    @Body()
    dto: {
      text: string;
      documentType?: string;
    },
  ): Promise<ApiResponseDto<any>> {
    const result = await this.healthReportExtractionService.extractFromText({
      text: dto?.text,
      documentType: dto?.documentType,
    });
    return ApiResponseDto.success(result);
  }
}
