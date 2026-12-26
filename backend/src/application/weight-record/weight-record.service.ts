import {
  Injectable,
  Logger,
  NotFoundException,
  ForbiddenException,
  Inject,
} from '@nestjs/common';
import {
  PrismaWeightRecordRepository,
  WeightRecordData,
} from '../../infrastructure/repositories/prisma-weight-record.repository';
import { PrismaDogRepository } from '../../infrastructure/repositories/prisma-dog.repository';
import { CreateWeightRecordDto } from '../../interfaces/dto/weight-record/create-weight-record.dto';
import { UpdateWeightRecordDto } from '../../interfaces/dto/weight-record/update-weight-record.dto';
import { DOG_REPOSITORY } from '../dog/dog.service';
import type { DogRepository } from '../../domain/dog/dog.repository';
import type { Dog } from '../../domain/dog/dog.entity';
import { WeightGoalPlanService } from '../weight-goal-plan/weight-goal-plan.service';

@Injectable()
export class WeightRecordService {
  private readonly logger = new Logger(WeightRecordService.name);

  constructor(
    @Inject('PrismaWeightRecordRepository')
    private readonly weightRecordRepo: PrismaWeightRecordRepository,
    @Inject(DOG_REPOSITORY)
    private readonly dogRepo: DogRepository,
    @Inject('PrismaDogRepository')
    private readonly prismaDogRepo: PrismaDogRepository,
    private readonly weightGoalPlanService: WeightGoalPlanService,
  ) {}

  async create(
    customerId: string,
    dto: CreateWeightRecordDto & { dogId: string }, // dogId required (added by controller)
  ): Promise<WeightRecordData> {
    // Verify dog exists and belongs to customer
    const dog = await this.dogRepo.findById(dto.dogId);
    if (!dog) {
      throw new NotFoundException('Dog not found');
    }
    if (dog.ownerId !== customerId) {
      throw new ForbiddenException('Access denied');
    }

    await this.ensureDogPersistedInPrisma(dog);

    // Create weight record
    const recordDate = new Date(dto.recordDate);
    const latestBefore = await this.findLatestWeightRecord(dto.dogId);
    const isLatestRecord =
      !latestBefore || recordDate.getTime() >= latestBefore.recordDate.getTime();
    const shouldSync =
      dto.syncedToProfile !== undefined ? dto.syncedToProfile : isLatestRecord;

    const record = await this.weightRecordRepo.create({
      dogId: dto.dogId,
      recordDate,
      weightKg: dto.weightKg,
      note: dto.note,
      syncedToProfile: shouldSync,
    });

    if (shouldSync) {
      dog.updateProfile({
        currentWeightKg: dto.weightKg,
        weightUpdatedAt: recordDate,
      });
      await this.dogRepo.save(dog);
    }

    /**
     * 计划生效时，按这次称重自动校正力度（阶段 B1-5）。
     *
     * **双层保护**：applyWeighIn 内部自己有 try/catch，这里再包一层。
     * 理由 —— 记录体重是顾客手输的数据，丢了没法补；而计划调整只是锦上添花。
     * 任何情况下都不该让后者把前者的响应变成失败。
     */
    try {
      if (isLatestRecord) {
        await this.weightGoalPlanService.applyWeighIn(
          dto.dogId,
          dto.weightKg,
          new Date(dto.recordDate),
        );
      } else {
        await this.weightGoalPlanService.recalibrateAfterWeightMutation(
          dto.dogId,
        );
      }
    } catch (error) {
      this.logger.error(
        `称重后触发计划校正失败（dogId=${dto.dogId}）：${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }

    return record;
  }

  async findByDogId(
    customerId: string,
    dogId: string,
    limit?: number,
    offset?: number,
  ): Promise<{ records: WeightRecordData[]; total: number }> {
    // Verify dog exists and belongs to customer
    const dog = await this.dogRepo.findById(dogId);
    if (!dog) {
      throw new NotFoundException('Dog not found');
    }
    if (dog.ownerId !== customerId) {
      throw new ForbiddenException('Access denied');
    }

    return this.weightRecordRepo.findByDogId(dogId, { limit, offset });
  }

  async update(
    customerId: string,
    recordId: string,
    dto: UpdateWeightRecordDto,
  ): Promise<WeightRecordData> {
    const record = await this.weightRecordRepo.findById(recordId);
    if (!record) {
      throw new NotFoundException('Weight record not found');
    }

    const dog = await this.dogRepo.findById(record.dogId);
    if (!dog || dog.ownerId !== customerId) {
      throw new ForbiddenException('Access denied');
    }

    const updated = await this.weightRecordRepo.update(recordId, {
      ...(dto.recordDate !== undefined
        ? { recordDate: new Date(dto.recordDate) }
        : {}),
      ...(dto.weightKg !== undefined ? { weightKg: dto.weightKg } : {}),
      ...(dto.note !== undefined ? { note: dto.note } : {}),
      ...(dto.syncedToProfile !== undefined
        ? { syncedToProfile: dto.syncedToProfile }
        : {}),
    });

    if (dto.syncedToProfile) {
      dog.updateProfile({
        currentWeightKg: updated.weightKg,
        weightUpdatedAt: updated.recordDate,
      });
      await this.dogRepo.save(dog);
    } else if (dto.recordDate !== undefined || dto.weightKg !== undefined) {
      await this.reconcileDogWeightToLatest(dog);
    }

    try {
      await this.weightGoalPlanService.recalibrateAfterWeightMutation(
        record.dogId,
      );
    } catch (error) {
      this.logger.error(
        `编辑体重后重算计划失败（dogId=${record.dogId}）：${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }

    return updated;
  }

  async delete(customerId: string, recordId: string): Promise<void> {
    // Verify record exists and belongs to customer's dog
    const record = await this.weightRecordRepo.findById(recordId);
    if (!record) {
      throw new NotFoundException('Weight record not found');
    }

    const dog = await this.dogRepo.findById(record.dogId);
    if (!dog || dog.ownerId !== customerId) {
      throw new ForbiddenException('Access denied');
    }

    await this.weightRecordRepo.delete(recordId);
    await this.reconcileDogWeightToLatest(dog);

    try {
      await this.weightGoalPlanService.recalibrateAfterWeightMutation(
        record.dogId,
      );
    } catch (error) {
      this.logger.error(
        `删除体重后重算计划失败（dogId=${record.dogId}）：${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }

  async updateSyncedToProfile(
    customerId: string,
    recordId: string,
    synced: boolean,
  ): Promise<WeightRecordData> {
    // Verify record exists and belongs to customer's dog
    const record = await this.weightRecordRepo.findById(recordId);
    if (!record) {
      throw new NotFoundException('Weight record not found');
    }

    const dog = await this.dogRepo.findById(record.dogId);
    if (!dog || dog.ownerId !== customerId) {
      throw new ForbiddenException('Access denied');
    }

    return this.weightRecordRepo.updateSyncedToProfile(recordId, synced);
  }

  private async findLatestWeightRecord(
    dogId: string,
  ): Promise<WeightRecordData | null> {
    try {
      const res = await this.weightRecordRepo.findByDogId(dogId, {
        limit: 1,
        offset: 0,
      });
      return res?.records?.[0] ?? null;
    } catch {
      return null;
    }
  }

  /** 删改体重记录后自动将档案当前体重对齐/回退到最新有效记录 */
  private async reconcileDogWeightToLatest(dog: Dog): Promise<void> {
    const latest = await this.findLatestWeightRecord(dog.id);
    if (!latest) return;
    if (
      Math.abs(dog.currentWeightKg - latest.weightKg) >= 0.001 ||
      !dog.weightUpdatedAt ||
      dog.weightUpdatedAt.getTime() !== latest.recordDate.getTime()
    ) {
      dog.updateProfile({
        currentWeightKg: latest.weightKg,
        weightUpdatedAt: latest.recordDate,
      });
      await this.dogRepo.save(dog);
    }
  }

  private async ensureDogPersistedInPrisma(dog: Dog): Promise<void> {
    const prismaDog = await this.prismaDogRepo.findById(dog.id);
    if (!prismaDog) {
      await this.prismaDogRepo.save(dog);
    }
  }
}
