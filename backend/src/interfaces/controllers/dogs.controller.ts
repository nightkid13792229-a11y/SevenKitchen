/**
 * Dogs Controller
 * Handles dog profile related endpoints
 */

import {
  Controller,
  Post,
  Get,
  Put,
  Delete,
  Body,
  Param,
  Query,
  Req,
  HttpCode,
  HttpStatus,
  ValidationPipe,
  UsePipes,
  UseGuards,
  UseInterceptors,
  UploadedFile,
  BadRequestException,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import {
  ApiTags,
  ApiOperation,
  ApiResponse,
  ApiParam,
  ApiBody,
  ApiSecurity,
  ApiHeader,
  ApiQuery,
  ApiConsumes,
} from '@nestjs/swagger';
import { Prisma } from '@prisma/client';
import {
  DogService,
  DOG_REPOSITORY,
  DOG_BREED_REPOSITORY,
  RECIPE_REPOSITORY,
} from '../../application/dog/dog.service';
import type { DogRepository } from '../../domain/dog/dog.repository';
import type { DogBreedRepository } from '../../domain/dog/dog-breed.repository';
import type { RecipeRepository } from '../../domain/recipe/recipe.repository';
import {
  MEDICAL_RECORD_REPOSITORY,
  CHECKUP_RECORD_REPOSITORY,
  ALLERGY_RECORD_REPOSITORY,
  HealthService,
} from '../../application/health/health.service';
import type { MedicalRecordRepository } from '../../domain/health/health.repository';
import type { CheckupRecordRepository } from '../../domain/health/health.repository';
import type { AllergyRecordRepository } from '../../domain/health/health.repository';
import { Inject } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { PrismaService } from '../../infrastructure/prisma.service';
import { TencentCosService } from '../../infrastructure/services/tencent-cos.service';
import { CreateDogDto } from '../dto/dogs/create-dog.dto';
import { UpdateDogDto } from '../dto/dogs/update-dog.dto';
import { CalcPreviewDto } from '../dto/dogs/calc-preview.dto';
import { CalcDogForRecipeDto } from '../dto/dogs/calc-for-recipe.dto';
import { UpdateFeedingPlannerConfigDto } from '../dto/dogs/feeding-planner-config.dto';
import {
  DogDetailResponseDto,
  DogProfileDto,
  DogCalcResultDto,
} from '../dto/dogs/dog-response.dto';
import {
  calculateDogEnergy,
  OrderStatus,
  TreatInputMode,
  TreatLevel,
} from '../../domain';
import { ApiResponseDto } from '../dto/common/response.dto';
import { Dog } from '../../domain/dog/dog.entity';
import { mapDogProfileToSeriesLifeStage } from '../../domain/recipe/recipe-series';
import { AuthGuard, CurrentUser } from '../auth';
import type { RequestUser } from '../auth';
import { MIXED_BREED_VIRTUAL_ID } from '../../domain/dog/constants';
import { WeightRecordService } from '../../application/weight-record/weight-record.service';
import { WeightGoalPlanService } from '../../application/weight-goal-plan/weight-goal-plan.service';
import { OrderService } from '../../application/order/order.service';
import { CreateWeightRecordDto } from '../dto/weight-record/create-weight-record.dto';
import { UpdateWeightRecordDto } from '../dto/weight-record/update-weight-record.dto';
import {
  WeightRecordResponseDto,
  WeightRecordListResponseDto,
} from '../dto/weight-record/weight-record-response.dto';
import { parseYYYYMMDD } from '../../utils/date-helpers';

const ALLOWED_HEALTH_ATTACHMENT_MIME_TYPES = [
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/gif',
  'image/webp',
  'image/heic',
  'image/heif',
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'video/mp4',
  'video/quicktime',
  'video/x-m4v',
  'video/webm',
];

const ALLOWED_HEALTH_ATTACHMENT_EXTENSIONS = [
  '.jpg',
  '.jpeg',
  '.png',
  '.gif',
  '.webp',
  '.heic',
  '.heif',
  '.pdf',
  '.doc',
  '.docx',
  '.xls',
  '.xlsx',
  '.mp4',
  '.mov',
  '.m4v',
  '.webm',
];

function isHealthVideoAttachment(
  file: Express.Multer.File,
  originalFilename?: string,
): boolean {
  if (String(file?.mimetype || '').toLowerCase().startsWith('video/')) {
    return true;
  }
  const normalizedName = resolveUploadFilename(file, originalFilename)
    .split('?')[0]
    .toLowerCase();
  return ['.mp4', '.mov', '.m4v', '.webm'].some((ext) =>
    normalizedName.endsWith(ext),
  );
}

function resolveUploadFilename(
  file: Express.Multer.File,
  originalFilename?: string,
): string {
  const explicit = String(originalFilename || '').trim();
  if (explicit && /\.[a-z0-9]{2,6}$/i.test(explicit)) {
    return explicit;
  }
  return file.originalname || explicit || 'upload.bin';
}

function hasAllowedHealthAttachmentType(
  file: Express.Multer.File,
  originalFilename?: string,
) {
  if (ALLOWED_HEALTH_ATTACHMENT_MIME_TYPES.includes(file.mimetype)) {
    return true;
  }

  const normalizedName = resolveUploadFilename(file, originalFilename)
    .split('?')[0]
    .toLowerCase();
  return ALLOWED_HEALTH_ATTACHMENT_EXTENSIONS.some((extension) =>
    normalizedName.endsWith(extension),
  );
}

/** 档案接口要用的品种信息：品种名 + 体况问卷的选项换算表（深胸细腰型犬专用） */
interface BreedInfoForProfile {
  name: string;
  bcsScoreMap: number[];
}

@ApiTags('Dogs')
@Controller('api/v1/dogs')
@UsePipes(new ValidationPipe({ transform: true, whitelist: true }))
export class DogsController {
  constructor(
    @Inject(DOG_REPOSITORY)
    private readonly dogRepository: DogRepository,
    @Inject(DOG_BREED_REPOSITORY)
    private readonly dogBreedRepository: DogBreedRepository,
    @Inject(RECIPE_REPOSITORY)
    private readonly recipeRepository: RecipeRepository,
    @Inject(MEDICAL_RECORD_REPOSITORY)
    private readonly medicalRecordRepository: MedicalRecordRepository,
    @Inject(CHECKUP_RECORD_REPOSITORY)
    private readonly checkupRecordRepository: CheckupRecordRepository,
    @Inject(ALLERGY_RECORD_REPOSITORY)
    private readonly allergyRecordRepository: AllergyRecordRepository,
    private readonly dogService: DogService,
    private readonly weightRecordService: WeightRecordService,
    private readonly weightGoalPlanService: WeightGoalPlanService,
    private readonly prisma: PrismaService,
    private readonly cosService: TencentCosService,
    private readonly orderService?: OrderService,
    @Optional() private readonly healthService?: HealthService,
  ) {}

  @Post()
  @UseGuards(AuthGuard)
  @ApiOperation({ summary: 'Create a new dog profile' })
  @ApiSecurity('X-Customer-Id')
  @ApiHeader({
    name: 'X-Customer-Id',
    description: 'Customer ID for authentication',
    required: true,
  })
  @ApiBody({ type: CreateDogDto })
  @ApiResponse({
    status: 201,
    description: 'Dog profile created successfully',
    type: DogDetailResponseDto,
  })
  @ApiResponse({ status: 400, description: 'Invalid input' })
  @ApiResponse({
    status: 401,
    description: 'Unauthorized - X-Customer-Id header required',
  })
  async createDog(
    @Body() createDogDto: CreateDogDto,
    @CurrentUser() user: RequestUser,
  ): Promise<ApiResponseDto<DogDetailResponseDto>> {
    // Map customerId to ownerId (domain uses ownerId)
    const ownerId = user.customerId;

    const dog = await this.dogService.createDogProfile({
      ownerId,
      name: createDogDto.name,
      breedId: createDogDto.breedId,
      customBreedName: createDogDto.customBreedName,
      birthday: new Date(createDogDto.birthday),
      gender: createDogDto.gender,
      isNeutered: createDogDto.isNeutered,
      currentWeightKg: createDogDto.currentWeightKg,
      bcsScore: createDogDto.bcsScore,
      activityLevel: createDogDto.activityLevel,
      lifeStageOverride: createDogDto.lifeStageOverride,
      sizeClassOverride: createDogDto.sizeClassOverride,
      mealsPerDay: createDogDto.mealsPerDay,
      treatInputMode: createDogDto.treatInputMode,
      treatLevel: createDogDto.treatLevel,
      manualTreatKcal: createDogDto.manualTreatKcal,
      medicalHistory: createDogDto.medicalHistory,
      allergyFoods: createDogDto.allergyFoods,
      pickyFoods: createDogDto.pickyFoods,
      // 「顾客是否亲自选过这一项」：定制门槛按确认状态判定，不按"有没有值"
      bcsScoreConfirmed: createDogDto.bcsScoreConfirmed,
      activityLevelConfirmed: createDogDto.activityLevelConfirmed,
      mealsPerDayConfirmed: createDogDto.mealsPerDayConfirmed,
      preferredFoods: createDogDto.preferredFoods,
      matingDate: createDogDto.matingDate,
      expectedDueDate: createDogDto.expectedDueDate,
      deliveryDate: createDogDto.deliveryDate,
      litterSize: createDogDto.litterSize,
    });

    // Save medical records if provided
    if (createDogDto.medicalRecords && createDogDto.medicalRecords.length > 0) {
      try {
        for (const record of createDogDto.medicalRecords) {
          // 使用parseYYYYMMDD正确解析日期（处理上海时区）
          const visitDate = record.visitDate
            ? parseYYYYMMDD(record.visitDate.split('T')[0])
            : new Date();

          await this.medicalRecordRepository.create({
            dogId: dog.id,
            visitDate: visitDate,
            chiefComplaint: record.chiefComplaint,
            diagnosis: record.diagnosis || '',
            treatment: null,
            labValues: null,
            exams: null,
            vitals: null,
            medications: [],
            status: 'RECOVERED', // Default status for historical records
            followUpDate: null,
            veterinarian: null,
            notes: record.notes || null,
            attachments: record.attachments || [],
          });
        }
        console.log(
          `[DogsController] Created ${createDogDto.medicalRecords.length} medical records for dog ${dog.id}`,
        );
      } catch (error: any) {
        console.error(
          `[DogsController] Failed to save medical records for dog ${dog.id}:`,
          error,
        );
        // Don't fail the entire operation if medical records save fails
      }
    }

    // Save checkup records if provided
    if (createDogDto.checkupRecords && createDogDto.checkupRecords.length > 0) {
      try {
        for (const record of createDogDto.checkupRecords) {
          // 使用parseYYYYMMDD正确解析日期（处理上海时区）
          // 如果日期字符串包含时间部分，先提取日期部分
          const dateOnly = record.checkupDate.split('T')[0];
          const checkupDate = parseYYYYMMDD(dateOnly);

          await this.checkupRecordRepository.create({
            dogId: dog.id,
            checkupDate: checkupDate,
            checkupType: record.checkupType,
            // 建档表单里的 notes 历史上就是"检查所见"，保持原语义；
            // 体检专属的备注列 2026-10-01 才加，建档流程不涉及；
            // 化验数据列 2026-10-02 才加，同样不涉及。
            labValues: null,
            findings: record.notes || '',
            recommendations: null,
            notes: null,
            veterinarian: null,
            attachments: record.attachments || [],
          });
        }
        console.log(
          `[DogsController] Created ${createDogDto.checkupRecords.length} checkup records for dog ${dog.id}`,
        );
      } catch (error: any) {
        console.error(
          `[DogsController] Failed to save checkup records for dog ${dog.id}:`,
          error,
        );
        // Don't fail the entire operation if checkup records save fails
      }
    }

    // Save allergy records if provided
    if (createDogDto.allergyRecords && createDogDto.allergyRecords.length > 0) {
      try {
        // 同一只狗 + 同一过敏原只能有一条（数据库上有唯一约束），
        // 建档表单里若重复提交同一个词，这里先去掉重复项，
        // 否则会撞约束、被下面的 catch 吞掉、整批都存不进去。
        const seen = new Set<string>();
        for (const record of createDogDto.allergyRecords) {
          const allergen = String(record.allergen ?? '').trim();
          if (!allergen || seen.has(allergen)) {
            continue;
          }
          seen.add(allergen);
          await this.allergyRecordRepository.create({
            dogId: dog.id,
            allergen,
            notes: record.notes || null,
            certainty: 'SUSPECTED',
            source: 'OWNER',
            attachments: record.attachments || [],
          });
        }
        console.log(
          `[DogsController] Created ${seen.size} allergy records for dog ${dog.id}`,
        );
      } catch (error: any) {
        console.error(
          `[DogsController] Failed to save allergy records for dog ${dog.id}:`,
          error,
        );
        // Don't fail the entire operation if allergy records save fails
      }
    }

    // 试算失败不能连累建档：这条狗此时**已经写进库里了**，
    // 若在这里抛出去，顾客看到的是"创建失败"，实际档案已经存在 ——
    // 他会再建一次，于是出现重复档案。详情与更新接口早就是「只警告、不失败」，
    // 这里补齐成同一口径。
    let calcResult = null;
    try {
      calcResult = await this.dogService.calcPreview(dog.id);
    } catch (error: any) {
      console.warn(
        `[DogsController] Failed to calculate preview for created dog ${dog.id}:`,
        error.message,
      );
    }

    const response: DogDetailResponseDto = {
      profile: this.mapDogToProfileDto(
        dog,
        await this.resolveBreedInfoMap(dog.breedId),
      ),
      calcResult,
    };

    return ApiResponseDto.success(response);
  }

  @Put(':id')
  @UseGuards(AuthGuard)
  @ApiOperation({ summary: 'Update dog profile' })
  @ApiSecurity('X-Customer-Id')
  @ApiHeader({
    name: 'X-Customer-Id',
    description: 'Customer ID for authentication',
    required: true,
  })
  @ApiParam({ name: 'id', description: 'Dog ID' })
  @ApiBody({ type: UpdateDogDto })
  @ApiResponse({
    status: 200,
    description: 'Dog profile updated successfully',
    type: DogDetailResponseDto,
  })
  @ApiResponse({ status: 404, description: 'Dog not found' })
  @ApiResponse({ status: 400, description: 'Invalid input' })
  @ApiResponse({
    status: 401,
    description: 'Unauthorized - X-Customer-Id header required',
  })
  async updateDog(
    @Param('id') id: string,
    @Body() updateDogDto: UpdateDogDto,
    @CurrentUser() user: RequestUser,
  ): Promise<ApiResponseDto<DogDetailResponseDto>> {
    // 归属校验：此前这里同样没有校验，任意登录用户可以改别人的档案
    const existingDog = await this.dogRepository.findById(id);
    if (!existingDog) {
      throw new NotFoundException('Dog not found');
    }
    this.assertDogAccessible(existingDog.ownerId, user);

    const dog = await this.dogService.updateDogProfile(id, updateDogDto);

    if (updateDogDto.medicalRecords !== undefined) {
      await this.replaceMedicalRecords(id, updateDogDto.medicalRecords);
    }

    if (updateDogDto.checkupRecords !== undefined) {
      await this.replaceCheckupRecords(id, updateDogDto.checkupRecords);
    }

    if (updateDogDto.allergyRecords !== undefined) {
      await this.replaceAllergyRecords(id, updateDogDto.allergyRecords);
    }

    // Try to calculate preview, but don't fail if calculation fails
    let calcResult = null;
    try {
      calcResult = await this.dogService.calcPreview(dog.id);
    } catch (error: any) {
      // Log the error but continue - allow updating dog profile even if calculation fails
      console.warn(
        `[DogsController] Failed to calculate preview for updated dog ${id}:`,
        error.message,
      );
    }

    const healthRecords = await this.loadDogHealthRecordDtos(id);
    const response: DogDetailResponseDto = {
      profile: this.mapDogToProfileDto(
        dog,
        await this.resolveBreedInfoMap(dog.breedId),
        healthRecords.medicalRecords,
        healthRecords.checkupRecords,
        healthRecords.allergyRecords,
      ),
      calcResult,
    };

    return ApiResponseDto.success(response);
  }

  /**
   * 档案归属校验。
   *
   * 允许两种身份：
   *   1. 档案主人本人；
   *   2. 员工 / 管理员 —— 员工端的「宠物档案」入口需要代客户查看与维护档案
   *      （staff-orders 会带着 dogId 打开爱犬概览页，而该页依赖 GET /dogs/:id）。
   *
   * 不满足时统一抛 404 而不是 403，避免通过错误码探测出「这个 ID 确实存在」。
   */
  private assertDogAccessible(ownerId: string, user: RequestUser): void {
    if (ownerId === user.customerId) return;
    if (user.role === 'STAFF' || user.role === 'ADMIN') return;

    throw new NotFoundException('Dog not found');
  }

  private async replaceMedicalRecords(
    dogId: string,
    medicalRecords: UpdateDogDto['medicalRecords'],
  ): Promise<void> {
    const existingRecords = await this.medicalRecordRepository.findByDogId(dogId);
    const removedAttachmentKeys = this.collectRemovedAttachmentKeys(
      existingRecords,
      medicalRecords,
    );

    if (medicalRecords && medicalRecords.length > 0) {
      for (const record of medicalRecords) {
        const visitDate = record.visitDate
          ? parseYYYYMMDD(record.visitDate.split('T')[0])
          : new Date();

        await this.medicalRecordRepository.create({
          dogId,
          visitDate,
          chiefComplaint: record.chiefComplaint,
          diagnosis: record.diagnosis || '',
          // 化验数据列 2026-10-02 才加，建档/编辑这两条路都不涉及
          labValues: null,
          treatment: null,
          exams: null,
          vitals: null,
          medications: [],
          status: 'RECOVERED',
          followUpDate: null,
          veterinarian: null,
          notes: record.notes || null,
          attachments: record.attachments || [],
        });
      }
      console.log(
        `[DogsController] Updated ${medicalRecords.length} medical records for dog ${dogId}`,
      );
    } else {
      console.log(`[DogsController] Cleared all medical records for dog ${dogId}`);
    }

    for (const record of existingRecords) {
      await this.medicalRecordRepository.delete(record.id);
    }
    await this.cleanupRemovedAttachments('medical', removedAttachmentKeys);
  }

  private async replaceCheckupRecords(
    dogId: string,
    checkupRecords: UpdateDogDto['checkupRecords'],
  ): Promise<void> {
    const existingCheckups = await this.checkupRecordRepository.findByDogId(dogId);
    const removedAttachmentKeys = this.collectRemovedAttachmentKeys(
      existingCheckups,
      checkupRecords,
    );

    if (checkupRecords && checkupRecords.length > 0) {
      for (const record of checkupRecords) {
        const dateOnly = record.checkupDate.split('T')[0];
        const checkupDate = parseYYYYMMDD(dateOnly);

        await this.checkupRecordRepository.create({
          dogId,
          checkupDate,
          checkupType: record.checkupType,
          // 化验数据列 2026-10-02 才加，建档/编辑这两条路都不涉及
          labValues: null,
          // 同上：建档表单的 notes 是"检查所见"，不是备注
          findings: record.notes || '',
          recommendations: null,
          notes: null,
          veterinarian: null,
          attachments: record.attachments || [],
        });
      }
      console.log(
        `[DogsController] Updated ${checkupRecords.length} checkup records for dog ${dogId}`,
      );
    } else {
      console.log(`[DogsController] Cleared all checkup records for dog ${dogId}`);
    }

    for (const checkup of existingCheckups) {
      await this.checkupRecordRepository.delete(checkup.id);
    }
    await this.cleanupRemovedAttachments('checkup', removedAttachmentKeys);
  }

  /**
   * 按条同步过敏记录（2026-10-04 第一期改造）。
   *
   * ── 改造前是什么样 ──────────────────────────────────────────
   *   "先把这只狗所有过敏记录删光，再把提交的插进去"。
   *   两个后果：
   *     1. 在"客户端读取"与"客户端提交"之间新增的记录
   *        （顾客在健康管理页点了一个标签、定制单同步进来的一条）
   *        **会被静默删除** —— 没有任何提示，顾客的记录就没了；
   *     2. 每次保存都会换一批新 id，附件清理只能靠比对 COS key，
   *        行的身份完全丢失。
   *
   * ── 现在怎么做 ──────────────────────────────────────────────
   *   按"过敏原名称"做差集，只增、只删真正没了的：
   *     · 提交里有、库里没有      → 新增
   *     · 库里也有、提交里也有    → 更新（保留 id 与可信度）
   *     · 库里没有、提交里有      → 删除，并清理它的 COS 附件
   *   这样并发写入的记录不会再被误删。
   *
   * 注意：这个接口仍然保留"提交即为全量"的语义 ——
   * 它被建档/改档表单使用，表单里就是要表达"这只狗的过敏就是这些"。
   * 单条增删请走 /dogs/:dogId/allergies。
   */
  private async replaceAllergyRecords(
    dogId: string,
    allergyRecords: UpdateDogDto['allergyRecords'],
  ): Promise<void> {
    const existingAllergies = await this.allergyRecordRepository.findByDogId(dogId);
    const submitted = Array.isArray(allergyRecords) ? allergyRecords : [];

    const keyOf = (value: unknown) => String(value ?? '').trim();
    const existingByAllergen = new Map<string, (typeof existingAllergies)[number]>();
    for (const record of existingAllergies) {
      const key = keyOf((record as { allergen?: string }).allergen);
      if (key && !existingByAllergen.has(key)) {
        existingByAllergen.set(key, record);
      }
    }

    let created = 0;
    let updated = 0;
    const keptIds = new Set<string>();

    for (const record of submitted) {
      const allergen = keyOf(record?.allergen);
      if (!allergen) {
        continue;
      }

      const existing = existingByAllergen.get(allergen);
      if (existing) {
        keptIds.add(existing.id);
        await this.allergyRecordRepository.update(existing.id, {
          notes: record.notes ?? null,
          attachments: record.attachments ?? [],
        });
        updated += 1;
        continue;
      }

      await this.allergyRecordRepository.create({
        dogId,
        allergen,
        notes: record.notes || null,
        certainty: 'SUSPECTED',
        source: 'OWNER',
        attachments: record.attachments || [],
      });
      created += 1;
    }

    // 只删"这次提交里确实没有"的，并且要清理它们的云端附件
    const removed = existingAllergies.filter(
      (record: { id: string }) => !keptIds.has(record.id),
    );
    const removedAttachmentKeys = removed.flatMap(
      (record: { attachments?: string[] }) =>
        Array.isArray(record.attachments) ? record.attachments : [],
    );

    for (const record of removed) {
      await this.allergyRecordRepository.delete(record.id);
    }
    await this.cleanupRemovedAttachments('allergy', removedAttachmentKeys);

    console.log(
      `[DogsController] Allergy records synced for dog ${dogId}: ` +
        `+${created} ~${updated} -${removed.length}`,
    );
  }

  private async loadDogHealthRecordDtos(id: string): Promise<{
    medicalRecords: any[];
    checkupRecords: any[];
    allergyRecords: any[];
  }> {
    const medicalRecords = (await this.medicalRecordRepository.findByDogId(id)).map(
      (record: any) => ({
        id: record.id,
        chiefComplaint: record.chiefComplaint,
        visitDate: record.visitDate
          ? record.visitDate.toISOString().split('T')[0]
          : null,
        diagnosis: record.diagnosis || null,
        notes: record.notes || null,
        attachments: record.attachments || [],
      }),
    );
    console.log(
      `[DogsController] Loaded ${medicalRecords.length} medical records for dog ${id}`,
    );

    const checkupRecords = (await this.checkupRecordRepository.findByDogId(id)).map(
      (record: any) => ({
        id: record.id,
        checkupDate: record.checkupDate.toISOString().split('T')[0],
        checkupType: record.checkupType,
        notes: record.findings || null,
        attachments: record.attachments || [],
      }),
    );
    console.log(
      `[DogsController] Loaded ${checkupRecords.length} checkup records for dog ${id}`,
    );

    const allergyRecords = (await this.allergyRecordRepository.findByDogId(id)).map(
      (record: any) => ({
        id: record.id,
        allergen: record.allergen,
        notes: record.notes || null,
        attachments: record.attachments || [],
      }),
    );
    console.log(
      `[DogsController] Loaded ${allergyRecords.length} allergy records for dog ${id}`,
    );

    return {
      medicalRecords,
      checkupRecords,
      allergyRecords,
    };
  }

  private collectRemovedAttachmentKeys(
    existingRecords: Array<{ attachments?: unknown }> | null | undefined,
    nextRecords: Array<{ attachments?: unknown }> | null | undefined,
  ): string[] {
    const currentKeys = this.extractAttachmentKeys(existingRecords);
    const nextKeys = new Set(this.extractAttachmentKeys(nextRecords));

    return currentKeys.filter((key) => !nextKeys.has(key));
  }

  private extractAttachmentKeys(
    records: Array<{ attachments?: unknown }> | null | undefined,
  ): string[] {
    if (!Array.isArray(records)) {
      return [];
    }

    const keys = new Set<string>();

    for (const record of records) {
      if (!Array.isArray(record?.attachments)) {
        continue;
      }

      for (const attachment of record.attachments) {
        if (typeof attachment !== 'string' || !attachment.trim()) {
          continue;
        }

        try {
          const key = new URL(attachment).pathname.replace(/^\/+/, '');
          if (key) {
            keys.add(key);
          }
        } catch {
          // Ignore malformed attachment URLs so they do not block record updates.
        }
      }
    }

    return Array.from(keys);
  }

  private async cleanupRemovedAttachments(
    recordType: 'medical' | 'checkup' | 'allergy',
    keys: string[],
  ): Promise<void> {
    if (!keys.length) {
      return;
    }

    const results = await Promise.allSettled(
      keys.map((key) => this.cosService.deleteImage(key)),
    );

    results.forEach((result, index) => {
      if (result.status === 'rejected') {
        console.error(
          `[DogsController] Failed to delete ${recordType} attachment from COS:`,
          keys[index],
          result.reason,
        );
      }
    });
  }

  @Delete(':id')
  @UseGuards(AuthGuard)
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete dog profile for current customer' })
  @ApiSecurity('X-Customer-Id')
  @ApiHeader({
    name: 'X-Customer-Id',
    description: 'Customer ID for authentication',
    required: true,
  })
  @ApiParam({ name: 'id', description: 'Dog ID' })
  @ApiResponse({ status: 204, description: 'Dog profile deleted successfully' })
  @ApiResponse({ status: 404, description: 'Dog not found' })
  @ApiResponse({
    status: 400,
    description: 'Dog has related orders and cannot be deleted',
  })
  async deleteDog(
    @Param('id') id: string,
    @CurrentUser() user: RequestUser,
  ): Promise<void> {
    const dog = await this.dogRepository.findById(id);
    if (!dog || dog.ownerId !== user.customerId) {
      throw new NotFoundException('Dog not found');
    }

    const activeOrdersCount = await this.prisma.order.count({
      where: {
        dogId: id,
        customerId: user.customerId,
        status: {
          notIn: [OrderStatus.COMPLETED, OrderStatus.CANCELLED],
        },
      },
    });

    if (activeOrdersCount > 0) {
      throw new BadRequestException(
        '当前宠物仍有关联中的订单，请先取消或完成订单后再删除档案',
      );
    }

    const customRecipeOrderCount = await this.prisma.customRecipeOrder.count({
      where: {
        dogId: id,
        customerId: user.customerId,
      },
    });

    if (customRecipeOrderCount > 0) {
      throw new BadRequestException(
        '当前宠物存在关联的定制食谱订单，暂不支持删除档案',
      );
    }

    try {
      await this.dogRepository.delete(id);
    } catch (error: unknown) {
      const errorMessage = error instanceof Error ? error.message : '';
      if (
        (error instanceof Prisma.PrismaClientKnownRequestError &&
          error.code === 'P2003') ||
        errorMessage.includes('foreign key') ||
        errorMessage.includes('Foreign key')
      ) {
        throw new BadRequestException(
          '当前宠物存在关联历史订单，暂不支持删除档案',
        );
      }

      throw error;
    }
  }

  @Get('breeds')
  @ApiOperation({ summary: 'List all dog breeds' })
  @ApiResponse({
    status: 200,
    description: 'List of dog breeds',
  })
  async listBreeds(): Promise<ApiResponseDto<any[]>> {
    const breeds = await this.dogBreedRepository.findAll();
    const breedDtos = breeds.map((breed) => this.mapBreedToDto(breed));
    return ApiResponseDto.success(breedDtos);
  }

  @Get('breeds/hot')
  @ApiOperation({ summary: 'List hot standard dog breeds' })
  @ApiResponse({
    status: 200,
    description: 'Hot standard breeds ranked by dog profile usage',
  })
  async listHotBreeds(): Promise<ApiResponseDto<any[]>> {
    const breeds = await this.dogBreedRepository.findHotBreeds(10);
    const breedDtos = breeds.map((breed) => this.mapBreedToDto(breed));
    return ApiResponseDto.success(breedDtos);
  }

  private readonly breedSearchMissRateWindowMs = 60_000;
  private readonly breedSearchMissMaxPerWindow = 20;
  private readonly breedSearchMissHits = new Map<string, number[]>();

  private allowBreedSearchMissReport(clientKey: string): boolean {
    const now = Date.now();
    const cutoff = now - this.breedSearchMissRateWindowMs;
    if (this.breedSearchMissHits.size > 500) {
      for (const [key, timestamps] of this.breedSearchMissHits.entries()) {
        const recent = timestamps.filter((ts) => ts >= cutoff);
        if (recent.length === 0) {
          this.breedSearchMissHits.delete(key);
        } else {
          this.breedSearchMissHits.set(key, recent);
        }
      }
    }
    const recent = (this.breedSearchMissHits.get(clientKey) ?? []).filter(
      (ts) => ts >= cutoff,
    );
    if (recent.length >= this.breedSearchMissMaxPerWindow) {
      this.breedSearchMissHits.set(clientKey, recent);
      return false;
    }
    recent.push(now);
    this.breedSearchMissHits.set(clientKey, recent);
    return true;
  }

  @Post('breeds/search-miss')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Record a zero-result breed search keyword' })
  async recordBreedSearchMiss(
    @Body() body: { keyword?: string },
    @Req() req?: any,
  ): Promise<ApiResponseDto<{ recorded: boolean }>> {
    const keyword = String(body?.keyword ?? '').trim();
    if (!keyword) {
      return ApiResponseDto.success({ recorded: false });
    }
    const forwarded = req?.headers?.['x-forwarded-for'];
    const clientIp =
      (Array.isArray(forwarded) ? forwarded[0] : String(forwarded ?? ''))
        .split(',')[0]
        .trim() ||
      req?.ip ||
      req?.socket?.remoteAddress ||
      'unknown';
    if (!this.allowBreedSearchMissReport(clientIp)) {
      return ApiResponseDto.success({ recorded: false });
    }
    await this.dogService.recordBreedSearchMiss(keyword);
    return ApiResponseDto.success({ recorded: true });
  }

  @Get()
  @UseGuards(AuthGuard)
  @ApiOperation({ summary: 'List dogs for current customer' })
  @ApiSecurity('X-Customer-Id')
  @ApiHeader({
    name: 'X-Customer-Id',
    description: 'Customer ID for authentication',
    required: true,
  })
  @ApiResponse({
    status: 200,
    description: 'List of dogs for current customer',
    type: [DogProfileDto],
  })
  @ApiResponse({
    status: 401,
    description: 'Unauthorized - X-Customer-Id header required',
  })
  async listDogs(
    @CurrentUser() user: RequestUser,
  ): Promise<ApiResponseDto<DogProfileDto[]>> {
    // Map customerId to ownerId (domain uses ownerId)
    const ownerId = user.customerId;

    const dogs = await this.dogRepository.findByOwnerId(ownerId);

    // Load all breeds to create breed name map
    const breeds = await this.dogBreedRepository.findAll();
    const breedMap = new Map<string, BreedInfoForProfile>();
    // 同时保留完整的品种实体：生命阶段判定需要它的体型/成犬月龄/老年岁数
    const breedEntityMap = new Map<string, (typeof breeds)[number]>();
    breeds.forEach((breed) => {
      breedMap.set(breed.id, {
        name: breed.name,
        bcsScoreMap: breed.bcsScoreMap ?? [],
      });
      breedEntityMap.set(breed.id, breed);
    });

    const profiles: DogProfileDto[] = dogs.map((dog) =>
      this.mapDogToProfileDto(
        dog,
        breedMap,
        undefined,
        undefined,
        undefined,
        this.resolveDogRecipeLifeStage(dog, breedEntityMap),
      ),
    );

    return ApiResponseDto.success(profiles);
  }

  @Get(':id/finished-food-history')
  @UseGuards(AuthGuard)
  @ApiOperation({ summary: 'List finished-food order history for current customer dog' })
  @ApiSecurity('X-Customer-Id')
  @ApiHeader({
    name: 'X-Customer-Id',
    description: 'Customer ID for authentication',
    required: true,
  })
  @ApiParam({ name: 'id', description: 'Dog ID' })
  async listFinishedFoodHistory(
    @Param('id') id: string,
    @CurrentUser() user: RequestUser,
  ): Promise<ApiResponseDto<any[]> | ApiResponseDto<null>> {
    const dog = await this.dogRepository.findById(id);
    if (!dog || dog.ownerId !== user.customerId) {
      return ApiResponseDto.error(404, 'Dog not found');
    }
    if (!this.orderService) {
      throw new NotFoundException('Order service not available');
    }

    const history = await this.orderService.listDogFinishedFoodHistory(
      id,
      user.customerId,
    );
    return ApiResponseDto.success(history);
  }

  @Get(':id')
  @UseGuards(AuthGuard)
  @ApiOperation({ summary: 'Get dog profile detail' })
  @ApiSecurity('X-Customer-Id')
  @ApiHeader({
    name: 'X-Customer-Id',
    description: 'Customer ID for authentication',
    required: true,
  })
  @ApiParam({ name: 'id', description: 'Dog ID' })
  @ApiResponse({
    status: 200,
    description: 'Dog profile retrieved successfully',
    type: DogDetailResponseDto,
  })
  @ApiResponse({ status: 404, description: 'Dog not found' })
  @ApiResponse({
    status: 401,
    description: 'Unauthorized - X-Customer-Id header required',
  })
  async getDog(
    @Param('id') id: string,
    @CurrentUser() user: RequestUser,
  ): Promise<ApiResponseDto<DogDetailResponseDto> | ApiResponseDto<null>> {
    const dog = await this.dogRepository.findById(id);
    if (!dog) {
      return ApiResponseDto.error(404, 'Dog not found');
    }

    // 归属校验：此前这里只查了「狗存在」，没有校验「是不是你的狗」，
    // 任意登录用户只要猜到 ID 就能读到别人的档案。
    this.assertDogAccessible(dog.ownerId, user);

    // Load breed to get breed name
    const breedMap = await this.resolveBreedInfoMap(dog.breedId);

    const healthRecords = await this.loadDogHealthRecordDtos(id);

    // Try to calculate preview, but don't fail if calculation fails
    let calcResult = null;
    try {
      calcResult = await this.dogService.calcPreview(dog.id);
    } catch (error: any) {
      // Log the error but continue - allow loading dog profile even if calculation fails
      console.warn(
        `[DogsController] Failed to calculate preview for dog ${id}:`,
        error.message,
      );
    }

    const response: DogDetailResponseDto = {
      profile: this.mapDogToProfileDto(
        dog,
        breedMap,
        healthRecords.medicalRecords,
        healthRecords.checkupRecords,
        healthRecords.allergyRecords,
      ),
      calcResult,
    };

    return ApiResponseDto.success(response);
  }

  @Post('calc-preview')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Calculate energy requirement preview (dry-run)' })
  @ApiBody({ type: CalcPreviewDto })
  @ApiResponse({
    status: 200,
    description: 'Calculation preview',
    type: DogCalcResultDto,
  })
  @ApiResponse({ status: 400, description: 'Invalid input' })
  async calcPreview(
    @Body() calcPreviewDto: CalcPreviewDto,
  ): Promise<ApiResponseDto<DogCalcResultDto | null>> {
    // Load breed for calculation
    // For mixed breed dogs, use virtual ID and breed will be null
    let breed = null;
    if (calcPreviewDto.breedId !== MIXED_BREED_VIRTUAL_ID) {
      breed = await this.dogBreedRepository.findById(calcPreviewDto.breedId);
      if (!breed) {
        return ApiResponseDto.error(400, 'Breed not found');
      }
    }

    // Create temporary dog entity for calculation (no database save needed)
    const tempDog = new Dog(
      'temp-calc-id',
      'temp-owner-id',
      'Temp',
      calcPreviewDto.breedId,
      calcPreviewDto.customBreedName ?? null,
      new Date(calcPreviewDto.birthday),
      calcPreviewDto.gender,
      calcPreviewDto.isNeutered,
      calcPreviewDto.currentWeightKg,
      calcPreviewDto.bcsScore,
      calcPreviewDto.activityLevel,
      calcPreviewDto.lifeStageOverride,
      calcPreviewDto.sizeClassOverride ?? null,
      calcPreviewDto.mealsPerDay ?? 2,
      calcPreviewDto.treatInputMode ?? TreatInputMode.ESTIMATE_LEVEL,
      calcPreviewDto.treatLevel ?? TreatLevel.LOW,
      calcPreviewDto.manualTreatKcal ?? null,
      null, // medicalHistory
      null, // allergyFoods
      null, // pickyFoods
      0,
      null, // avatarUrl
      null, // weightUpdatedAt
      null, // bcsScoreConfirmedAt
      null, // bcsConfirmedWeightKg
      null, // activityLevelConfirmedAt
      null, // mealsPerDayConfirmedAt
      null, // preferredFoods
      this.parseOptionalDate(calcPreviewDto.matingDate),
      this.parseOptionalDate(calcPreviewDto.expectedDueDate),
      this.parseOptionalDate(calcPreviewDto.deliveryDate),
      calcPreviewDto.litterSize ?? null,
    );

    // Direct calculation without database save
    const calcResult = calculateDogEnergy(tempDog, undefined, breed, true);

    const result: DogCalcResultDto = {
      rer: calcResult.rer,
      totalDer: calcResult.der,
      finalFoodKcal: calcResult.finalFoodKcal,
      treatDeduction: calcResult.treatDeduction,
      isTreatCapped: calcResult.isTreatCapped,
      dailyIntakeG: calcResult.dailyIntakeG,
      calcDetails: calcResult.calcDetails,
    };

    return ApiResponseDto.success(result);
  }

  // ==========================================
  // Weight Record Endpoints
  // ==========================================

  @Post(':dogId/weight-records')
  @UseGuards(AuthGuard)
  @ApiOperation({ summary: 'Create a weight record for a dog' })
  @ApiSecurity('X-Customer-Id')
  @ApiParam({ name: 'dogId', description: 'Dog ID' })
  @ApiBody({ type: CreateWeightRecordDto })
  @ApiResponse({
    status: 201,
    description: 'Weight record created successfully',
    type: WeightRecordResponseDto,
  })
  async createWeightRecord(
    @Param('dogId') dogId: string,
    @Body() dto: CreateWeightRecordDto,
    @CurrentUser() user: RequestUser,
  ): Promise<ApiResponseDto<WeightRecordResponseDto>> {
    const record = await this.weightRecordService.create(user.customerId, {
      ...dto,
      dogId,
    });

    const planFeedback = await this.tryLoadLatestWeightFeedback(
      user.customerId,
      dogId,
    );

    return ApiResponseDto.success(
      this.mapWeightRecordToDto(record, planFeedback),
    );
  }

  @Put('weight-records/:recordId')
  @UseGuards(AuthGuard)
  @ApiOperation({ summary: 'Update a weight record' })
  @ApiSecurity('X-Customer-Id')
  @ApiParam({ name: 'recordId', description: 'Weight record ID' })
  @ApiBody({ type: UpdateWeightRecordDto })
  @ApiResponse({
    status: 200,
    description: 'Weight record updated successfully',
    type: WeightRecordResponseDto,
  })
  async updateWeightRecord(
    @Param('recordId') recordId: string,
    @Body() dto: UpdateWeightRecordDto,
    @CurrentUser() user: RequestUser,
  ): Promise<ApiResponseDto<WeightRecordResponseDto>> {
    const record = await this.weightRecordService.update(
      user.customerId,
      recordId,
      dto,
    );
    const planFeedback = await this.tryLoadLatestWeightFeedback(
      user.customerId,
      record.dogId,
    );

    return ApiResponseDto.success(
      this.mapWeightRecordToDto(record, planFeedback),
    );
  }

  @Get(':dogId/weight-records')
  @UseGuards(AuthGuard)
  @ApiOperation({ summary: 'Get weight records for a dog' })
  @ApiSecurity('X-Customer-Id')
  @ApiParam({ name: 'dogId', description: 'Dog ID' })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  @ApiQuery({ name: 'offset', required: false, type: Number })
  @ApiResponse({
    status: 200,
    description: 'Weight records retrieved successfully',
    type: WeightRecordListResponseDto,
  })
  async getWeightRecords(
    @Param('dogId') dogId: string,
    @Query('limit') limit?: number,
    @Query('offset') offset?: number,
    @CurrentUser() user?: RequestUser,
  ): Promise<ApiResponseDto<WeightRecordListResponseDto>> {
    const result = await this.weightRecordService.findByDogId(
      user!.customerId,
      dogId,
      limit ? parseInt(limit.toString()) : undefined,
      offset ? parseInt(offset.toString()) : undefined,
    );

    return ApiResponseDto.success({
      total: result.total,
      records: result.records.map((r) => this.mapWeightRecordToDto(r)),
    });
  }

  @Delete('weight-records/:recordId')
  @UseGuards(AuthGuard)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Delete a weight record' })
  @ApiSecurity('X-Customer-Id')
  @ApiParam({ name: 'recordId', description: 'Weight record ID' })
  @ApiResponse({
    status: 200,
    description: 'Weight record deleted successfully',
  })
  async deleteWeightRecord(
    @Param('recordId') recordId: string,
    @CurrentUser() user: RequestUser,
  ): Promise<ApiResponseDto<null>> {
    await this.weightRecordService.delete(user.customerId, recordId);
    return ApiResponseDto.success(null);
  }

  @Put('weight-records/:recordId/sync')
  @UseGuards(AuthGuard)
  @ApiOperation({ summary: 'Update syncedToProfile flag' })
  @ApiSecurity('X-Customer-Id')
  @ApiParam({ name: 'recordId', description: 'Weight record ID' })
  @ApiBody({
    schema: { type: 'object', properties: { synced: { type: 'boolean' } } },
  })
  @ApiResponse({
    status: 200,
    description: 'Sync flag updated successfully',
    type: WeightRecordResponseDto,
  })
  async updateWeightRecordSynced(
    @Param('recordId') recordId: string,
    @Body('synced') synced: boolean,
    @CurrentUser() user: RequestUser,
  ): Promise<ApiResponseDto<WeightRecordResponseDto>> {
    const record = await this.weightRecordService.updateSyncedToProfile(
      user.customerId,
      recordId,
      synced,
    );

    return ApiResponseDto.success(this.mapWeightRecordToDto(record));
  }

  private async tryLoadLatestWeightFeedback(
    customerId: string,
    dogId: string,
  ): Promise<Record<string, any> | null> {
    try {
      const plan = await this.weightGoalPlanService.getCurrentPlan(
        customerId,
        dogId,
      );
      return plan?.lastWeighInFeedback ?? null;
    } catch {
      return null;
    }
  }

  private mapWeightRecordToDto(
    record: any,
    planFeedback: Record<string, any> | null = null,
  ): WeightRecordResponseDto {
    return {
      id: record.id,
      dogId: record.dogId,
      recordDate: record.recordDate.toISOString().split('T')[0],
      weightKg: record.weightKg,
      note: record.note,
      syncedToProfile: record.syncedToProfile,
      createdAt: record.createdAt.toISOString(),
      ...(planFeedback ? { planFeedback } : {}),
    };
  }

  /**
   * 用后端权威实现解析该狗狗的「食谱生命阶段」。
   *
   * 前端曾自己算过一遍，但认不出混血犬的体型（后端靠 sizeClassOverride），
   * 算不出时会退化成"匹配"静默放行 —— 所以统一由后端给出。
   */
  private resolveDogRecipeLifeStage(
    dog: Dog,
    breedEntityMap: Map<string, any>,
  ): string | undefined {
    try {
      return mapDogProfileToSeriesLifeStage({
        birthday: dog.birthday,
        gender: dog.gender as any,
        lifeStageOverride: dog.lifeStageOverride as any,
        activityLevel: dog.activityLevel as any,
        sizeClassOverride: dog.sizeClassOverride as any,
        breed: breedEntityMap.get(dog.breedId) ?? null,
      });
    } catch (error) {
      // 解析失败不影响档案列表本身
      return undefined;
    }
  }

  /**
   * 单只狗狗的「品种信息」映射（品种名 + 选项换算表）。
   *
   * 四个返回档案的接口（列表 / 详情 / 建档 / 更新）**必须给出同一份 breedName**
   * 与同一份 bcsScoreMap**。
   * 2026-09-28 修复的真实缺陷：建档（POST）与更新（PUT）当时直接调用
   * `mapDogToProfileDto(dog)` / `mapDogToProfileDto(dog, undefined, ...)`，
   * 没有传 breedMap，于是这两个接口回的 breedName 恒为 null（除非有自定义品种名）。
   *
   * 后果：顾客端「食谱定制」页确认门槛后会把 PUT 响应合并回选中的狗，
   * 品种就从"柯基"变成"未知品种"——而同一屏顶部的选择器仍显示"面包 - 柯基"
   * （那是列表阶段拼好的字符串），同一屏自相矛盾。
   */
  private async resolveBreedInfoMap(
    breedId: string,
  ): Promise<Map<string, BreedInfoForProfile>> {
    const breed = await this.dogBreedRepository.findById(breedId);

    return breed
      ? new Map([
          [
            breedId,
            {
              name: breed.name,
              bcsScoreMap: breed.bcsScoreMap ?? [],
            },
          ],
        ])
      : new Map();
  }

  private mapDogToProfileDto(
    dog: Dog,
    breedMap?: Map<string, BreedInfoForProfile>,
    medicalRecords?: any[] | null,
    checkupRecords?: any[] | null,
    allergyRecords?: any[] | null,
    recipeLifeStage?: string,
  ): DogProfileDto {
    // Determine breed name: custom breed name takes priority, then lookup from breed map
    const breedInfo = breedMap?.get(dog.breedId) ?? null;
    const breedName = dog.customBreedName || breedInfo?.name || null;
    /**
     * 选项换算表只认标准犬种记录 —— 混血犬填的是自定义品种名，
     * 没有犬种记录也就没有换算表（不能拿自定义名字去猜犬种）。
     */
    const bcsScoreMap = breedInfo?.bcsScoreMap ?? [];

    return {
      id: dog.id,
      ownerId: dog.ownerId,
      name: dog.name,
      breedId: dog.breedId,
      breedName,
      customBreedName: dog.customBreedName,
      bcsScoreMap,
      ...(recipeLifeStage ? { recipeLifeStage } : {}),
      avatarUrl: dog.avatarUrl,
      birthday: dog.birthday.toISOString(),
      gender: dog.gender,
      isNeutered: dog.isNeutered,
      currentWeightKg: dog.currentWeightKg,
      // 体重最后更新时间：小程序据此给出「体重有点久了，要不要更新一下」的提醒（只提醒、不阻断）
      weightUpdatedAt: dog.weightUpdatedAt
        ? dog.weightUpdatedAt.toISOString()
        : null,
      bcsScore: dog.bcsScore,
      activityLevel: dog.activityLevel,
      // 确认状态：前端据此判断"这份档案是否满足定制门槛"，
      // 未确认的进入定制页时要求顾客补确认（老档案不追溯）。
      bcsScoreConfirmed: Boolean(dog.bcsScoreConfirmedAt),
      // 阶段 C7/C8：档案页要显示确认状态，并按「3 个月或体重变化 ≥5%」提醒重评
      bcsScoreConfirmedAt: dog.bcsScoreConfirmedAt ?? null,
      bcsConfirmedWeightKg: dog.bcsConfirmedWeightKg ?? null,
      activityLevelConfirmed: Boolean(dog.activityLevelConfirmedAt),
      mealsPerDayConfirmed: Boolean(dog.mealsPerDayConfirmedAt),
      lifeStageOverride: dog.lifeStageOverride,
      matingDate: this.formatOptionalIsoDate(dog.matingDate),
      expectedDueDate: this.formatOptionalIsoDate(dog.expectedDueDate),
      deliveryDate: this.formatOptionalIsoDate(dog.deliveryDate),
      litterSize: dog.litterSize ?? null,
      sizeClassOverride: dog.sizeClassOverride,
      mealsPerDay: dog.mealsPerDay,
      treatInputMode: dog.treatInputMode,
      treatLevel: dog.treatLevel,
      manualTreatKcal: dog.manualTreatKcal,
      medicalHistory: dog.medicalHistory,
      medicalRecords: medicalRecords || null,
      checkupRecords: checkupRecords || null,
      allergyRecords: allergyRecords || null,
      allergyFoods: dog.allergyFoods,
      preferredFoods: dog.preferredFoods,
      pickyFoods: dog.pickyFoods,
      cachedTargetFoodKcal: dog.cachedTargetFoodKcal,
    };
  }

  private parseOptionalDate(value?: string | null): Date | null {
    if (!value) {
      return null;
    }
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }

  private formatOptionalIsoDate(
    value?: Date | string | null,
  ): string | null {
    if (!value) {
      return null;
    }
    const date = value instanceof Date ? value : new Date(value);
    return Number.isNaN(date.getTime()) ? null : date.toISOString();
  }

  private mapBreedToDto(breed: any) {
    return {
      id: breed.id,
      name: breed.name,
      aliases: breed.aliases || [],
      sizeCategory: breed.sizeCategory,
      adultAgeMonths: breed.adultAgeMonths,
      seniorAgeYears: breed.seniorAgeYears,
      averageAdultWeightKg: breed.averageAdultWeightKg,
      isCommon: breed.isCommon,
      /**
       * 体况问卷的选项换算表（按选项顺序，如灵缇 = [4,5,6,7,9]）。
       *
       * 小程序拿它把顾客选的选项换算成体况分；**空数组表示用标准分**。
       * 名单与换算表都在数据库，增删犬种或调整分数不用发小程序版本。
       */
      bcsScoreMap: breed.bcsScoreMap ?? [],
    };
  }

  // ==================== Calculate Dog for Recipe ====================

  /**
   * Calculate dog's daily food intake for a specific recipe
   * POST /api/v1/dogs/:id/calc-for-recipe
   *
   * This endpoint returns both kcal needs and gram amounts based on recipe energy density.
   * It's used in the recipe order page to initialize the per-meal feeding amount.
   */
  @Post(':id/calc-for-recipe')
  @UseGuards(AuthGuard)
  @ApiOperation({
    summary: 'Calculate daily food intake for a specific recipe',
    description:
      'Returns both kcal needs and gram amounts based on recipe energy density. Used for recipe order page.',
  })
  @ApiSecurity('X-Customer-Id')
  @ApiHeader({
    name: 'X-Customer-Id',
    description: 'Customer ID for authentication',
    required: true,
  })
  @ApiParam({ name: 'id', description: 'Dog ID' })
  @ApiBody({ type: CalcDogForRecipeDto })
  @ApiResponse({
    status: 200,
    description: 'Calculation result with daily intake in grams',
    schema: {
      type: 'object',
      properties: {
        code: { type: 'number', example: 0 },
        message: { type: 'string', example: 'Success' },
        data: {
          type: 'object',
          properties: {
            rer: {
              type: 'number',
              description: 'Resting Energy Requirement (kcal/day)',
              example: 417.2,
            },
            totalDer: {
              type: 'number',
              description: 'Total Daily Energy Requirement (kcal/day)',
              example: 667.5,
            },
            finalFoodKcal: {
              type: 'number',
              description: 'Final food kcal needed (after treat deduction)',
              example: 647.5,
            },
            treatDeduction: {
              type: 'number',
              description: 'Treat calories deducted (kcal/day)',
              example: 20.0,
            },
            isTreatCapped: {
              type: 'boolean',
              description: 'Whether treat deduction hit 10% safety cap',
              example: false,
            },
            dailyIntakeG: {
              type: 'number',
              description: 'Daily food intake in grams',
              example: 447,
            },
            perMealIntakeG: {
              type: 'number',
              description: 'Per-meal food intake in grams',
              example: 224,
            },
            mealsPerDay: {
              type: 'number',
              description: 'Number of meals per day',
              example: 2,
            },
            calcDetails: {
              type: 'object',
              description: 'Detailed calculation breakdown for display',
            },
          },
        },
      },
    },
  })
  @ApiResponse({ status: 400, description: 'Invalid input' })
  @ApiResponse({ status: 404, description: 'Dog or recipe not found' })
  @ApiResponse({
    status: 401,
    description: 'Unauthorized - X-Customer-Id header required',
  })
  async calcForRecipe(
    @Param('id') dogId: string,
    @Body() dto: CalcDogForRecipeDto,
    @CurrentUser() user: RequestUser,
  ): Promise<ApiResponseDto<any>> {
    // 1. Verify dog ownership
    const dog = await this.dogRepository.findById(dogId);
    if (!dog || dog.ownerId !== user.customerId) {
      return ApiResponseDto.error(404, 'Dog not found');
    }

    // 2. Load recipe to get energy density
    const recipe = await this.recipeRepository.findById(dto.recipeId);
    if (!recipe) {
      return ApiResponseDto.error(404, 'Recipe not found');
    }

    // 3. Load breed for calculation
    const breed = await this.dogBreedRepository.findById(dog.breedId);

    // 4. Calculate energy needs WITH recipe energy density
    const calcResult = calculateDogEnergy(
      dog,
      recipe.energyDensityKcalPerKg, // ✅ Key: pass energy density for gram calculation
      breed,
      true, // includeDetails
    );

    const override = await this.weightGoalPlanService.applyActivePlanOverride(
      dogId,
      calcResult.finalFoodKcal + calcResult.treatDeduction,
      calcResult.treatDeduction,
      {
        treatInputMode: dog.treatInputMode,
        treatLevel: dog.treatLevel,
        manualTreatKcal: dog.manualTreatKcal,
      },
    );
    const baselineDailyIntakeG = Math.round(calcResult.dailyIntakeG || 0);
    const dailyIntakeG =
      recipe.energyDensityKcalPerKg > 0
        ? Math.round((override.finalFoodKcal / recipe.energyDensityKcalPerKg) * 1000)
        : baselineDailyIntakeG;

    // 5. Build response
    const response = {
      rer: calcResult.rer,
      totalDer: override.grossKcal,
      finalFoodKcal: override.finalFoodKcal,
      baselineFinalFoodKcal: Math.round(calcResult.finalFoodKcal),
      treatDeduction:
        override.treatDeductionOverride !== undefined
          ? override.treatDeductionOverride
          : calcResult.treatDeduction,
      isTreatCapped:
        override.isTreatCappedOverride !== undefined
          ? override.isTreatCappedOverride
          : override.treatDeductionOverride === 0
            ? false
            : calcResult.isTreatCapped,
      dailyIntakeG,
      baselineDailyIntakeG,
      perMealIntakeG: dailyIntakeG
        ? Math.round(dailyIntakeG / dog.mealsPerDay)
        : 0,
      mealsPerDay: dog.mealsPerDay,
      energySource: override.source,
      planKcal: override.planKcal,
      planMode: override.planMode ?? 'STANDARD',
      planDirection: override.direction ?? null,
      planStatus: override.status ?? null,
      calcDetails: calcResult.calcDetails || {},
    };

    return ApiResponseDto.success(response);
  }

  // ==================== Calculate Dog Energy (Independent) ====================

  /**
   * Calculate dog's daily energy requirement (DER)
   * GET /api/v1/dogs/:id/energy-calculation
   *
   * This endpoint returns DER calculation without recipe-specific data.
   * Used in portion calculation page to get accurate DER values.
   */
  @Get(':id/energy-calculation')
  @UseGuards(AuthGuard)
  @ApiOperation({
    summary: 'Calculate dog daily energy requirement',
    description:
      'Returns DER (Daily Energy Requirement) calculation details. Used for portion calculation page.',
  })
  @ApiSecurity('X-Customer-Id')
  @ApiHeader({
    name: 'X-Customer-Id',
    description: 'Customer ID for authentication',
    required: true,
  })
  @ApiParam({ name: 'id', description: 'Dog ID' })
  @ApiResponse({
    status: 200,
    description: 'Energy calculation result',
    schema: {
      type: 'object',
      properties: {
        code: { type: 'number', example: 0 },
        message: { type: 'string', example: 'Success' },
        data: {
          type: 'object',
          properties: {
            rer: {
              type: 'number',
              description: 'Resting Energy Requirement (kcal/day)',
              example: 417.2,
            },
            der: {
              type: 'number',
              description: 'Daily Energy Requirement (kcal/day)',
              example: 667.5,
            },
            finalFoodKcal: {
              type: 'number',
              description: 'Final food kcal needed (after treat deduction)',
              example: 647.5,
            },
            treatDeduction: {
              type: 'number',
              description: 'Treat calories deducted (kcal/day)',
              example: 20.0,
            },
            isTreatCapped: {
              type: 'boolean',
              description: 'Whether treat deduction hit 10% safety cap',
              example: false,
            },
            calcDetails: {
              type: 'object',
              description: 'Detailed calculation breakdown for display',
            },
          },
        },
      },
    },
  })
  @ApiResponse({ status: 404, description: 'Dog not found' })
  @ApiResponse({
    status: 401,
    description: 'Unauthorized - X-Customer-Id header required',
  })
  async getEnergyCalculation(
    @Param('id') dogId: string,
    @CurrentUser() user: RequestUser,
  ): Promise<ApiResponseDto<any>> {
    // 1. Verify dog ownership
    const dog = await this.dogRepository.findById(dogId);
    if (!dog || dog.ownerId !== user.customerId) {
      return ApiResponseDto.error(404, 'Dog not found');
    }

    // 2. Load breed for calculation
    const breed = await this.dogBreedRepository.findById(dog.breedId);

    // 3. Calculate energy needs WITHOUT recipe energy density
    const calcResult = calculateDogEnergy(
      dog,
      undefined, // No energy density needed for pure DER calculation
      breed,
      true, // includeDetails
    );

    // 3.5 计划生效时改用计划值（阶段 B1-4）——
    //     计划才是顾客当下真正在执行的方案，算法默认输出只是没计划时的兜底。
    //     两版算法都满足 gross = finalFoodKcal + treatDeduction，据此还原毛值再替换。
    const override = await this.weightGoalPlanService.applyActivePlanOverride(
      dogId,
      calcResult.finalFoodKcal + calcResult.treatDeduction,
      calcResult.treatDeduction,
      {
        treatInputMode: dog.treatInputMode,
        treatLevel: dog.treatLevel,
        manualTreatKcal: dog.manualTreatKcal,
      },
    );

    const feedingPlannerConfig = await this.dogService
      .getFeedingPlannerConfig(dogId, user.customerId)
      .catch(() => null);

    // 4. Build response
    const response = {
      rer: calcResult.rer,
      der: override.grossKcal,
      finalFoodKcal: override.finalFoodKcal,
      baselineFinalFoodKcal: calcResult.finalFoodKcal,
      baselineGrossKcal: Math.round(
        calcResult.finalFoodKcal + (calcResult.treatDeduction || 0),
      ),
      baselineTreatDeduction: calcResult.treatDeduction,
      // 告诉前端这个数字是哪来的，页面才能显示「按减重计划」
      energySource: override.source,
      planKcal: override.planKcal,
      planMode: override.planMode ?? 'STANDARD',
      planDirection: override.direction ?? null,
      planStatus: override.status ?? null,
      treatDeduction:
        override.treatDeductionOverride !== undefined
          ? override.treatDeductionOverride
          : calcResult.treatDeduction,
      isTreatCapped:
        override.isTreatCappedOverride !== undefined
          ? override.isTreatCappedOverride
          : override.treatDeductionOverride === 0
            ? false
            : calcResult.isTreatCapped,
      feedingPlannerConfig,
      calcDetails: calcResult.calcDetails || {},
    };

    return ApiResponseDto.success(response);
  }

  /**
   * GET /api/v1/dogs/:id/feeding-planner-config
   * 获取狗狗云端记忆的每日喂食换算配置
   */
  @Get(':id/feeding-planner-config')
  @UseGuards(AuthGuard)
  @ApiOperation({ summary: 'Get per-dog saved feeding planner configuration' })
  @ApiSecurity('X-Customer-Id')
  @ApiParam({ name: 'id', description: 'Dog ID' })
  async getFeedingPlannerConfig(
    @Param('id') dogId: string,
    @CurrentUser() user: RequestUser,
  ): Promise<ApiResponseDto<any>> {
    const config = await this.dogService.getFeedingPlannerConfig(
      dogId,
      user.customerId,
    );
    return ApiResponseDto.success(config);
  }

  /**
   * PUT /api/v1/dogs/:id/feeding-planner-config
   * 保存狗狗每日喂食换算配置（混喂比例、自有狗粮热量、5 类零食换算）并按需同步零食比例到档案
   */
  @Put(':id/feeding-planner-config')
  @UseGuards(AuthGuard)
  @UsePipes(new ValidationPipe({ transform: true, whitelist: true }))
  @ApiOperation({ summary: 'Save per-dog feeding planner configuration' })
  @ApiSecurity('X-Customer-Id')
  @ApiParam({ name: 'id', description: 'Dog ID' })
  async updateFeedingPlannerConfig(
    @Param('id') dogId: string,
    @Body() dto: UpdateFeedingPlannerConfigDto,
    @CurrentUser() user: RequestUser,
  ): Promise<ApiResponseDto<any>> {
    const saved = await this.dogService.updateFeedingPlannerConfig(
      dogId,
      user.customerId,
      dto,
    );
    return ApiResponseDto.success(saved);
  }

  // ==================== Dog Avatar Upload ====================

  @Post(':id/avatar')
  @UseGuards(AuthGuard)
  @ApiOperation({ summary: 'Upload dog avatar image' })
  @ApiSecurity('X-Customer-Id')
  @ApiConsumes('multipart/form-data')
  @ApiParam({ name: 'id', description: 'Dog ID' })
  @ApiResponse({
    status: 201,
    description: 'Avatar uploaded successfully',
    schema: {
      type: 'object',
      properties: {
        code: { type: 'number', example: 0 },
        message: { type: 'string' },
        data: {
          type: 'object',
          properties: {
            url: { type: 'string', description: 'Avatar image URL' },
            key: { type: 'string', description: 'COS object key' },
          },
        },
      },
    },
  })
  @UseInterceptors(FileInterceptor('file'))
  async uploadDogAvatar(
    @Param('id') dogId: string,
    @UploadedFile() file: Express.Multer.File,
    @CurrentUser() user: RequestUser,
  ) {
    if (!file) {
      throw new BadRequestException('No file uploaded');
    }

    // Validate file size (5MB max)
    const maxSize = 5 * 1024 * 1024;
    if (file.size > maxSize) {
      throw new BadRequestException('File size exceeds 5MB limit');
    }

    // Validate file type
    const allowedTypes = ['image/jpeg', 'image/png', 'image/gif', 'image/webp'];
    if (!allowedTypes.includes(file.mimetype)) {
      throw new BadRequestException(
        'Invalid file type. Only JPG, PNG, GIF, and WEBP are allowed',
      );
    }

    // Verify dog ownership
    const dog = await this.dogRepository.findById(dogId);
    if (!dog) {
      throw new BadRequestException('Dog not found');
    }
    if (dog.ownerId !== user.customerId) {
      throw new BadRequestException('Access denied');
    }

    try {
      const result = await this.cosService.uploadImage(
        file,
        file.originalname,
        'dogs/avatars',
      );
      const previousAvatarUrl = dog.avatarUrl;

      dog.avatarUrl = result.url;
      await this.dogRepository.save(dog);

      if (previousAvatarUrl && previousAvatarUrl !== result.url) {
        try {
          await this.cosService.deleteImageByUrl(previousAvatarUrl);
        } catch (deleteError) {
          console.error(
            '[DogsController] Failed to delete old avatar:',
            deleteError,
          );
        }
      }

      return ApiResponseDto.success(result);
    } catch (error) {
      console.error('[DogsController] Avatar upload failed:', error);
      throw new BadRequestException('Failed to upload avatar');
    }
  }

  /**
   * Upload medical record attachment (image or PDF)
   * This is a temporary upload before creating the medical record
   * Files are uploaded to: medical-reports/temp/{timestamp}-{random}.{ext}
   */
  @Post('medical-records/upload-attachment')
  @UseGuards(AuthGuard)
  @ApiOperation({ summary: 'Upload medical record attachment (image/PDF)' })
  @ApiSecurity('X-Customer-Id')
  @ApiHeader({
    name: 'X-Customer-Id',
    description: 'Customer ID for authentication',
    required: true,
  })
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
  async uploadMedicalAttachment(
    @UploadedFile() file: Express.Multer.File,
    @CurrentUser() user: RequestUser,
    @Body('originalFilename') originalFilename?: string,
  ) {
    if (!file) {
      throw new BadRequestException('No file uploaded');
    }

    // Validate file size (30MB for short videos, 25MB for high-res images & multi-page PDFs)
    const isVideo = isHealthVideoAttachment(file, originalFilename);
    const maxSize = (isVideo ? 30 : 25) * 1024 * 1024;
    if (file.size > maxSize) {
      throw new BadRequestException(
        isVideo
          ? 'File size exceeds 30MB limit'
          : 'File size exceeds 25MB limit',
      );
    }

    // Validate file type (images + PDF + Word + Excel + short videos)
    if (!hasAllowedHealthAttachmentType(file, originalFilename)) {
      throw new BadRequestException(
        'Invalid file type. Only JPG, PNG, GIF, WEBP, HEIC, HEIF, PDF, DOC, DOCX, XLS, XLSX, MP4, MOV, M4V, and WEBM are allowed',
      );
    }

    try {
      // Upload to temporary directory
      // When medical record is created, backend will move these to proper directory
      const filename = resolveUploadFilename(file, originalFilename);
      const result = await this.cosService.uploadImage(
        file,
        filename,
        'medical-reports/temp',
      );

      return ApiResponseDto.success(result);
    } catch (error) {
      console.error(
        '[DogsController] Medical attachment upload failed:',
        error,
      );
      throw new BadRequestException('Failed to upload attachment');
    }
  }

  @Post('checkup-records/upload-attachment')
  @UseGuards(AuthGuard)
  @ApiOperation({ summary: 'Upload checkup record attachment (image/PDF)' })
  @ApiSecurity('X-Customer-Id')
  @ApiHeader({
    name: 'X-Customer-Id',
    description: 'Customer ID for authentication',
    required: true,
  })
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
  async uploadCheckupAttachment(
    @UploadedFile() file: Express.Multer.File,
    @CurrentUser() user: RequestUser,
    @Body('originalFilename') originalFilename?: string,
  ) {
    if (!file) {
      throw new BadRequestException('No file uploaded');
    }

    // Validate file size (30MB for short videos, 25MB for high-res images & multi-page PDFs)
    const isVideo = isHealthVideoAttachment(file, originalFilename);
    const maxSize = (isVideo ? 30 : 25) * 1024 * 1024;
    if (file.size > maxSize) {
      throw new BadRequestException(
        isVideo
          ? 'File size exceeds 30MB limit'
          : 'File size exceeds 25MB limit',
      );
    }

    // Validate file type (images + PDF + Word + Excel + short videos)
    if (!hasAllowedHealthAttachmentType(file, originalFilename)) {
      throw new BadRequestException(
        'Invalid file type. Only JPG, PNG, GIF, WEBP, HEIC, HEIF, PDF, DOC, DOCX, XLS, XLSX, MP4, MOV, M4V, and WEBM are allowed',
      );
    }

    try {
      // Upload to temporary directory
      const filename = resolveUploadFilename(file, originalFilename);
      const result = await this.cosService.uploadImage(
        file,
        filename,
        'checkup-reports/temp',
      );

      return ApiResponseDto.success(result);
    } catch (error) {
      console.error(
        '[DogsController] Checkup attachment upload failed:',
        error,
      );
      throw new BadRequestException('Failed to upload attachment');
    }
  }

  @Delete('medical-records/attachments')
  @UseGuards(AuthGuard)
  @ApiOperation({ summary: '删除病史记录附件' })
  @ApiSecurity('X-Customer-Id')
  @ApiHeader({
    name: 'X-Customer-Id',
    description: 'Customer ID for authentication',
    required: true,
  })
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        key: {
          type: 'string',
          description: 'COS文件Key',
          example: 'medical-reports/temp/1234567890-abc123.pdf',
        },
      },
      required: ['key'],
    },
  })
  @ApiResponse({
    status: 200,
    description: '文件删除成功',
  })
  async deleteMedicalAttachment(
    @Body() dto: { key: string },
  ): Promise<ApiResponseDto<any>> {
    if (!dto.key) {
      throw new BadRequestException('缺少文件Key');
    }

    console.log('[DogsController] Deleting medical attachment:', dto.key);

    try {
      if (this.healthService) {
        const res = await this.healthService.cleanupUnreferencedHealthAttachments(
          [dto.key],
          ['medical-reports/'],
        );
        return ApiResponseDto.success(res, '删除成功');
      }
      await this.cosService.deleteImage(dto.key);
      return ApiResponseDto.success(null, '删除成功');
    } catch (error) {
      console.error(
        '[DogsController] Failed to delete medical attachment:',
        error,
      );
      throw new BadRequestException('删除失败，请重试');
    }
  }

  @Delete('checkup-records/attachments')
  @UseGuards(AuthGuard)
  @ApiOperation({ summary: '删除体检记录附件' })
  @ApiSecurity('X-Customer-Id')
  @ApiHeader({
    name: 'X-Customer-Id',
    description: 'Customer ID for authentication',
    required: true,
  })
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        key: {
          type: 'string',
          description: 'COS文件Key',
          example: 'checkup-reports/temp/1234567890-abc123.pdf',
        },
      },
      required: ['key'],
    },
  })
  @ApiResponse({
    status: 200,
    description: '文件删除成功',
  })
  async deleteCheckupAttachment(
    @Body() dto: { key: string },
  ): Promise<ApiResponseDto<any>> {
    if (!dto.key) {
      throw new BadRequestException('缺少文件Key');
    }

    console.log('[DogsController] Deleting checkup attachment:', dto.key);

    try {
      if (this.healthService) {
        const res = await this.healthService.cleanupUnreferencedHealthAttachments(
          [dto.key],
          ['checkup-reports/'],
        );
        return ApiResponseDto.success(res, '删除成功');
      }
      await this.cosService.deleteImage(dto.key);
      return ApiResponseDto.success(null, '删除成功');
    } catch (error) {
      console.error(
        '[DogsController] Failed to delete checkup attachment:',
        error,
      );
      throw new BadRequestException('删除失败，请重试');
    }
  }

  @Post('health/temp-attachments/cleanup')
  @UseGuards(AuthGuard)
  @ApiOperation({ summary: '批量清理取消识别或放弃编辑的健康档案临时附件' })
  @ApiSecurity('X-Customer-Id')
  async cleanupTempHealthAttachments(
    @Body() dto: { keys?: string[] },
  ): Promise<ApiResponseDto<{ deletedCount: number }>> {
    const keys = Array.isArray(dto?.keys) ? dto.keys : [];
    if (!this.healthService || keys.length === 0) {
      return ApiResponseDto.success({ deletedCount: 0 });
    }
    const result =
      await this.healthService.cleanupUnreferencedHealthAttachments(
        keys.slice(0, 20),
        [
          'medical-reports/temp/',
          'checkup-reports/temp/',
          'allergy-records/',
          'vaccine-books/',
        ],
      );
    return ApiResponseDto.success(result);
  }
}
