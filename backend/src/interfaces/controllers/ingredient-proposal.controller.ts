import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { IngredientProposalService } from '../../application/ingredient-proposal/ingredient-proposal.service';
import type {
  ApproveProposalOptions,
  CreateIngredientProposalDto,
  ListIngredientProposalsQuery,
  UpdateIngredientProposalDto,
} from '../../application/ingredient-proposal/ingredient-proposal.types';
import { TencentCosService } from '../../infrastructure/services/tencent-cos.service';
import { AuthGuard, CurrentUser } from '../auth';
import type { RequestUser } from '../auth';
import { ApiResponseDto } from '../dto/common/response.dto';
import { AdminGuard, StaffGuard } from '../guards/role.guard';

const ALLOWED_IMAGE_MIMES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
]);
const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;

function detectImageExtension(
  buffer: Buffer,
): '.jpg' | '.png' | '.webp' | '.gif' | null {
  if (!buffer || buffer.length < 12) return null;
  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return '.jpg';
  }
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return '.png';
  }
  // GIF: GIF8
  if (
    buffer[0] === 0x47 &&
    buffer[1] === 0x49 &&
    buffer[2] === 0x46 &&
    buffer[3] === 0x38
  ) {
    return '.gif';
  }
  // WebP: RIFF....WEBP
  if (
    buffer[0] === 0x52 &&
    buffer[1] === 0x49 &&
    buffer[2] === 0x46 &&
    buffer[3] === 0x46 &&
    buffer[8] === 0x57 &&
    buffer[9] === 0x45 &&
    buffer[10] === 0x42 &&
    buffer[11] === 0x50
  ) {
    return '.webp';
  }
  return null;
}

@ApiTags('Admin Ingredient Proposals')
@ApiBearerAuth()
@Controller('api/v1/admin/ingredient-proposals')
@UseGuards(AuthGuard, StaffGuard)
export class IngredientProposalController {
  constructor(
    private readonly proposalService: IngredientProposalService,
    private readonly cosService: TencentCosService,
  ) {}

  @Get()
  @ApiOperation({ summary: '查询统一原料待审核提案列表' })
  async list(
    @Query() query: ListIngredientProposalsQuery,
  ): Promise<ApiResponseDto<any>> {
    const result = await this.proposalService.list(query);
    return ApiResponseDto.success(result);
  }

  @Post()
  @ApiOperation({ summary: '新建统一原料提案（支持 submitForReview=true 一步进待审）' })
  async create(
    @Body() dto: CreateIngredientProposalDto,
    @CurrentUser() user: RequestUser,
  ): Promise<ApiResponseDto<any>> {
    const result = await this.proposalService.create(dto, {
      userId: user.userId,
      role: user.role,
    });
    return ApiResponseDto.success(result);
  }

  // ⚠️ 静态路由 upload-image 和 batch-approve 必须放在 :id 之前
  @Post('upload-image')
  @UseInterceptors(
    FileInterceptor('file', { limits: { fileSize: MAX_UPLOAD_BYTES } }),
  )
  @ApiOperation({ summary: '无头上传提案图片（正面图/营养标签/DIY图/采购截图）' })
  async uploadImage(
    @UploadedFile() file?: Express.Multer.File,
  ): Promise<ApiResponseDto<{ url: string; key: string }>> {
    if (!file || !file.buffer || file.buffer.length === 0) {
      throw new BadRequestException('请上传图片文件（字段名 file）');
    }
    if (!ALLOWED_IMAGE_MIMES.has(String(file.mimetype || '').toLowerCase())) {
      throw new BadRequestException(
        `不支持的图片格式：${file.mimetype || 'unknown'}（仅支持 JPG/PNG/WebP/GIF）`,
      );
    }
    if (file.size > MAX_UPLOAD_BYTES) {
      throw new BadRequestException('图片大小不能超过 10MB');
    }
    const verifiedExt = detectImageExtension(file.buffer);
    if (!verifiedExt) {
      throw new BadRequestException(
        '文件内容不是有效的 JPG/PNG/WebP/GIF 图片',
      );
    }
    const safeFilename = `proposal-image${verifiedExt}`;

    const uploaded = await this.cosService.uploadImage(
      file,
      safeFilename,
      'ingredient-proposals',
    );
    return ApiResponseDto.success({ url: uploaded.url, key: uploaded.key });
  }

  @Post('batch-approve')
  @UseGuards(AdminGuard)
  @ApiOperation({ summary: '管理员安全批量审核通过（仅放行 0 阻断/0 提醒/0 食谱影响的提案）' })
  async batchApprove(
    @Body() body: { ids?: string[] },
    @CurrentUser() user: RequestUser,
  ): Promise<ApiResponseDto<any>> {
    if (!body || !Array.isArray(body.ids) || body.ids.length === 0) {
      throw new BadRequestException('请提供待批量审核的提案 ids');
    }
    const result = await this.proposalService.batchApprove(body.ids, {
      userId: user.userId,
      role: user.role,
    });
    return ApiResponseDto.success(result);
  }

  @Get(':id')
  @ApiOperation({ summary: '查询提案详情 + 实时字段 Diff + 实时体检与影响面' })
  async getById(@Param('id') id: string): Promise<ApiResponseDto<any>> {
    const result = await this.proposalService.getById(id);
    return ApiResponseDto.success(result);
  }

  @Patch(':id')
  @ApiOperation({ summary: '修改 DRAFT 或 REJECTED 提案' })
  async update(
    @Param('id') id: string,
    @Body() dto: UpdateIngredientProposalDto,
    @CurrentUser() user: RequestUser,
  ): Promise<ApiResponseDto<any>> {
    const result = await this.proposalService.update(id, dto, {
      userId: user.userId,
      role: user.role,
    });
    return ApiResponseDto.success(result);
  }

  @Post(':id/preview')
  @ApiOperation({ summary: '无副作用实时体检与下游影响预览' })
  async preview(
    @Param('id') id: string,
    @Body() options: ApproveProposalOptions = {},
  ): Promise<ApiResponseDto<any>> {
    const result = await this.proposalService.preview(id, options);
    return ApiResponseDto.success(result);
  }

  @Post(':id/submit')
  @ApiOperation({ summary: '提交提案进入待审核（不因 WARNING 阻拦）' })
  async submit(
    @Param('id') id: string,
    @CurrentUser() user: RequestUser,
  ): Promise<ApiResponseDto<any>> {
    const result = await this.proposalService.submit(id, {
      userId: user.userId,
      role: user.role,
    });
    return ApiResponseDto.success(result);
  }

  @Post(':id/approve')
  @UseGuards(AdminGuard)
  @ApiOperation({ summary: '管理员审核通过并单事务正式落库 + 全链路回查' })
  async approve(
    @Param('id') id: string,
    @Body() options: ApproveProposalOptions = {},
    @CurrentUser() user: RequestUser,
  ): Promise<ApiResponseDto<any>> {
    const result = await this.proposalService.approve(id, options, {
      userId: user.userId,
      role: user.role,
    });
    return ApiResponseDto.success(result);
  }

  @Post(':id/reject')
  @UseGuards(AdminGuard)
  @ApiOperation({ summary: '管理员退回修改（必填 reviewNote）' })
  async reject(
    @Param('id') id: string,
    @Body() body: { reviewNote?: string },
    @CurrentUser() user: RequestUser,
  ): Promise<ApiResponseDto<any>> {
    const result = await this.proposalService.reject(
      id,
      body?.reviewNote ?? '',
      {
        userId: user.userId,
        role: user.role,
      },
    );
    return ApiResponseDto.success(result);
  }

  @Delete(':id')
  @ApiOperation({ summary: '作废提案（他人创建的提案仅 ADMIN 可作废）' })
  async discard(
    @Param('id') id: string,
    @CurrentUser() user: RequestUser,
  ): Promise<ApiResponseDto<any>> {
    const result = await this.proposalService.discard(id, {
      userId: user.userId,
      role: user.role,
    });
    return ApiResponseDto.success(result);
  }

  @Post(':id/reverify')
  @ApiOperation({ summary: '对已落库提案重跑写入后全链路回查' })
  async reverify(@Param('id') id: string): Promise<ApiResponseDto<any>> {
    const result = await this.proposalService.reverify(id);
    return ApiResponseDto.success(result);
  }
}
