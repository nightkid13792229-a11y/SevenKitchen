import {
  BadRequestException,
  Body,
  Controller,
  Get,
  NotFoundException,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { NutritionGovernanceSourceType } from '@prisma/client';
import {
  IngredientCreationCandidateService,
  RawLibrarySearchValidationError,
} from '../../application/ingredient-creation/ingredient-creation-candidate.service';
import {
  IngredientCreationMergeService,
  type StatelessMergeInput,
} from '../../application/ingredient-creation/ingredient-creation-merge.service';
import { IngredientCreationOnlineService } from '../../application/ingredient-creation/ingredient-creation-online.service';
import type { PreparationState } from '../../domain/ingredient-creation/preparation-state';
import { PrismaService } from '../../infrastructure/prisma.service';
import { AuthGuard } from '../auth/auth.guard';
import { ApiResponseDto } from '../dto/common/response.dto';
import { StaffGuard } from '../guards/role.guard';

const VALID_SEARCH_MODES = new Set(['ranked', 'raw', 'library']);
const VALID_LIBRARIES = new Set<string>(
  Object.values(NutritionGovernanceSourceType),
);

function parseStringTerms(raw: unknown): string[] {
  if (!Array.isArray(raw)) {
    throw new BadRequestException('terms 必须是字符串数组');
  }
  const cleaned: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') {
      throw new BadRequestException('terms 中的每一项都必须是字符串');
    }
    const trimmed = item.trim();
    if (trimmed) cleaned.push(trimmed);
  }
  return cleaned;
}

/**
 * 统一只读营养源检索与无状态合并工具接口（供外部 Agent 与后台共用）。
 */
@ApiTags('Admin Ingredient Tools')
@ApiBearerAuth()
@Controller('api/v1/admin/ingredient-tools/nutrition-sources')
@UseGuards(AuthGuard, StaffGuard)
export class IngredientToolsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly candidateService: IngredientCreationCandidateService,
    private readonly onlineService: IngredientCreationOnlineService,
    private readonly mergeService: IngredientCreationMergeService,
  ) {}

  @Post('search')
  @ApiOperation({ summary: '检索本地营养源记录（支持 ranked / raw / library 模式）' })
  async search(
    @Body()
    body: {
      mode?: 'ranked' | 'raw' | 'library';
      name?: string;
      nameEn?: string;
      state?: PreparationState;
      limit?: number;
      terms?: any;
      library?: string;
    },
  ): Promise<ApiResponseDto<any>> {
    const mode = body?.mode ?? 'ranked';
    if (!VALID_SEARCH_MODES.has(String(mode))) {
      throw new BadRequestException(
        `不支持的检索模式：${String(mode)}（仅支持 ranked / raw / library）`,
      );
    }
    if (mode === 'raw') {
      try {
        const result = await this.candidateService.searchRawByLanguage({
          terms: body.terms ?? [],
        });
        return ApiResponseDto.success(result);
      } catch (error) {
        if (error instanceof RawLibrarySearchValidationError) {
          throw new BadRequestException(error.message);
        }
        throw error;
      }
    }
    if (mode === 'library') {
      const library = String(body.library ?? '').trim();
      if (!library) {
        throw new BadRequestException('library 模式必须指定 library');
      }
      if (!VALID_LIBRARIES.has(library)) {
        throw new BadRequestException(`不支持的营养库：${library}`);
      }
      const terms =
        body.terms !== undefined
          ? parseStringTerms(body.terms)
          : body.name?.trim()
            ? [body.name.trim()]
            : [];
      if (terms.length === 0) {
        throw new BadRequestException('library 模式必须提供至少 1 个检索词（terms 或 name）');
      }
      const result = await this.candidateService.searchByLibrary({
        library,
        terms,
        limit: body.limit,
      });
      return ApiResponseDto.success(result);
    }
    if (!body?.name?.trim() && !body?.nameEn?.trim()) {
      throw new BadRequestException('ranked 模式必须提供 name 或 nameEn');
    }
    const result = await this.candidateService.findCandidates(
      {
        name: body.name ?? '',
        nameEn: body.nameEn,
        state: body.state ?? 'RAW',
      },
      body.limit,
    );
    return ApiResponseDto.success(result);
  }

  @Get(':recordId')
  @ApiOperation({ summary: '读取单条 NutritionSourceRecord 完整数值与来源元数据' })
  async getRecord(
    @Param('recordId') recordId: string,
  ): Promise<ApiResponseDto<any>> {
    const record = await this.prisma.nutritionSourceRecord.findUnique({
      where: { id: recordId },
    });
    if (!record) {
      throw new NotFoundException(`营养源记录不存在: ${recordId}`);
    }
    return ApiResponseDto.success(record);
  }

  @Post('search-online')
  @ApiOperation({ summary: '白名单权威营养库联网检索并写入来源缓存表' })
  async searchOnline(
    @Body()
    body: {
      name?: string;
      nameEn?: string;
      state?: PreparationState;
      library?: string;
      terms?: string[];
    },
  ): Promise<ApiResponseDto<any>> {
    if (body?.library?.trim()) {
      const library = body.library.trim();
      if (!VALID_LIBRARIES.has(library)) {
        throw new BadRequestException(`不支持的营养库：${library}`);
      }
      const terms =
        body.terms !== undefined
          ? parseStringTerms(body.terms)
          : body.name?.trim()
            ? [body.name.trim()]
            : [];
      if (terms.length === 0) {
        throw new BadRequestException('联网按库检索必须提供至少 1 个检索词（terms 或 name）');
      }
      const result = await this.onlineService.searchOnlineLibrary({
        library,
        terms,
        state: body.state ?? 'RAW',
      });
      return ApiResponseDto.success(result);
    }
    if (!body?.name?.trim()) {
      throw new BadRequestException('必须提供 name 或 library + terms');
    }
    const result = await this.onlineService.searchOnline({
      name: body.name,
      nameEn: body.nameEn,
      state: body.state ?? 'RAW',
    });
    return ApiResponseDto.success(result);
  }

  @Post('merge')
  @ApiOperation({ summary: '无状态多源营养合并计算' })
  async merge(@Body() body: StatelessMergeInput): Promise<ApiResponseDto<any>> {
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      throw new BadRequestException('请求体必须是对象');
    }
    if (
      typeof body.primarySourceRecordId !== 'string' ||
      !body.primarySourceRecordId.trim()
    ) {
      throw new BadRequestException('必须提供 primarySourceRecordId');
    }
    if (
      body.supplementalSourceRecordIds !== undefined &&
      !Array.isArray(body.supplementalSourceRecordIds)
    ) {
      throw new BadRequestException('supplementalSourceRecordIds 必须是数组');
    }
    if (
      body.resolutions !== undefined &&
      !Array.isArray(body.resolutions)
    ) {
      throw new BadRequestException('resolutions 必须是数组');
    }
    const result = await this.mergeService.mergeStateless(body);
    return ApiResponseDto.success(result);
  }
}
