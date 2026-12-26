import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { WeightRecordService } from 'src/application/weight-record/weight-record.service';
import { Dog } from 'src/domain/dog/dog.entity';
import {
  ActivityLevel,
  DogGender,
  LifeStageOverride,
  TreatInputMode,
  TreatLevel,
} from 'src/domain';

describe('WeightRecordService', () => {
  const createDog = () =>
    new Dog(
      'dog-1',
      'customer-1',
      'Seven',
      'breed-1',
      null,
      new Date('2023-01-01'),
      DogGender.MALE,
      true,
      6.7,
      5,
      ActivityLevel.NORMAL,
      LifeStageOverride.NONE,
      null,
      2,
      TreatInputMode.ESTIMATE_LEVEL,
      TreatLevel.LOW,
      null,
      null,
      null,
      null,
      452,
    );

  const createMocks = () => ({
    weightRecordRepo: {
      create: jest.fn(),
      update: jest.fn(),
      findById: jest.fn(),
      findByDogId: jest.fn(),
      delete: jest.fn(),
      updateSyncedToProfile: jest.fn(),
    },
    dogRepo: {
      findById: jest.fn(),
      findByOwnerId: jest.fn(),
      save: jest.fn(),
      delete: jest.fn(),
    },
    prismaDogRepo: {
      findById: jest.fn(),
      findByOwnerId: jest.fn(),
      save: jest.fn(),
      delete: jest.fn(),
    },
    // 阶段 B1-5：称重后要触发计划的自动校正
    weightGoalPlanService: {
      applyWeighIn: jest.fn().mockResolvedValue(undefined),
      recalibrateAfterWeightMutation: jest.fn().mockResolvedValue(undefined),
    },
  });

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('persists the dog into Prisma before creating a weight record when only the active repo has it', async () => {
    const mocks = createMocks();
    const dog = createDog();
    const record = {
      id: 'record-1',
      dogId: dog.id,
      recordDate: new Date('2026-04-06'),
      weightKg: 6.5,
      note: 'after breakfast',
      syncedToProfile: false,
      createdAt: new Date('2026-04-06T12:00:00.000Z'),
    };

    mocks.dogRepo.findById.mockResolvedValue(dog);
    mocks.prismaDogRepo.findById.mockResolvedValue(null);
    mocks.prismaDogRepo.save.mockResolvedValue(dog);
    mocks.weightRecordRepo.create.mockResolvedValue(record);

    const service = new WeightRecordService(
      mocks.weightRecordRepo as any,
      mocks.dogRepo as any,
      mocks.prismaDogRepo as any,
      mocks.weightGoalPlanService as any,
    );

    await expect(
      service.create('customer-1', {
        dogId: dog.id,
        recordDate: '2026-04-06',
        weightKg: 6.5,
        note: 'after breakfast',
      }),
    ).resolves.toEqual(record);

    expect(mocks.prismaDogRepo.findById).toHaveBeenCalledWith(dog.id);
    expect(mocks.prismaDogRepo.save).toHaveBeenCalledWith(dog);
    expect(mocks.weightRecordRepo.create).toHaveBeenCalledWith({
      dogId: dog.id,
      recordDate: new Date('2026-04-06'),
      weightKg: 6.5,
      note: 'after breakfast',
      syncedToProfile: true,
    });
  });

  it('does not backfill Prisma when the dog already exists there', async () => {
    const mocks = createMocks();
    const dog = createDog();

    mocks.dogRepo.findById.mockResolvedValue(dog);
    mocks.prismaDogRepo.findById.mockResolvedValue(dog);
    mocks.weightRecordRepo.create.mockResolvedValue({
      id: 'record-1',
      dogId: dog.id,
      recordDate: new Date('2026-04-06'),
      weightKg: 6.5,
      note: null,
      syncedToProfile: false,
      createdAt: new Date('2026-04-06T12:00:00.000Z'),
    });

    const service = new WeightRecordService(
      mocks.weightRecordRepo as any,
      mocks.dogRepo as any,
      mocks.prismaDogRepo as any,
      mocks.weightGoalPlanService as any,
    );

    await service.create('customer-1', {
      dogId: dog.id,
      recordDate: '2026-04-06',
      weightKg: 6.5,
    });

    expect(mocks.prismaDogRepo.save).not.toHaveBeenCalled();
  });

  it('throws not found when the dog does not exist in the active repository', async () => {
    const mocks = createMocks();
    mocks.dogRepo.findById.mockResolvedValue(null);

    const service = new WeightRecordService(
      mocks.weightRecordRepo as any,
      mocks.dogRepo as any,
      mocks.prismaDogRepo as any,
      mocks.weightGoalPlanService as any,
    );

    await expect(
      service.create('customer-1', {
        dogId: 'missing-dog',
        recordDate: '2026-04-06',
        weightKg: 6.5,
      }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('throws forbidden when the dog belongs to another customer', async () => {
    const mocks = createMocks();
    mocks.dogRepo.findById.mockResolvedValue(
      new Dog(
        'dog-1',
        'customer-2',
        'Seven',
        'breed-1',
        null,
        new Date('2023-01-01'),
        DogGender.MALE,
        true,
        6.7,
        5,
        ActivityLevel.NORMAL,
        LifeStageOverride.NONE,
        null,
        2,
        TreatInputMode.ESTIMATE_LEVEL,
        TreatLevel.LOW,
        null,
        null,
        null,
        null,
        452,
      ),
    );

    const service = new WeightRecordService(
      mocks.weightRecordRepo as any,
      mocks.dogRepo as any,
      mocks.prismaDogRepo as any,
      mocks.weightGoalPlanService as any,
    );

    await expect(
      service.create('customer-1', {
        dogId: 'dog-1',
        recordDate: '2026-04-06',
        weightKg: 6.5,
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  // ==================== 称重后自动校正（阶段 B1-5） ====================

  it('记录体重后触发体重管理计划的自动校正', async () => {
    const mocks = createMocks();
    const dog = createDog();

    mocks.dogRepo.findById.mockResolvedValue(dog);
    mocks.prismaDogRepo.findById.mockResolvedValue(dog);
    mocks.weightRecordRepo.create.mockResolvedValue({
      id: 'record-1',
      dogId: dog.id,
      recordDate: new Date('2026-04-06'),
      weightKg: 6.5,
      note: null,
      syncedToProfile: false,
      createdAt: new Date('2026-04-06T12:00:00.000Z'),
    });

    const service = new WeightRecordService(
      mocks.weightRecordRepo as any,
      mocks.dogRepo as any,
      mocks.prismaDogRepo as any,
      mocks.weightGoalPlanService as any,
    );

    await service.create('customer-1', {
      dogId: dog.id,
      recordDate: '2026-04-06',
      weightKg: 6.5,
    });

    // 校正必须拿到这次称重的狗、体重与日期
    expect(mocks.weightGoalPlanService.applyWeighIn).toHaveBeenCalledWith(
      dog.id,
      6.5,
      new Date('2026-04-06'),
    );
  });

  it('计划调整抛错时不连累体重记录（记录已经写进去了）', async () => {
    const mocks = createMocks();
    const dog = createDog();
    const record = {
      id: 'record-1',
      dogId: dog.id,
      recordDate: new Date('2026-04-06'),
      weightKg: 6.5,
      note: null,
      syncedToProfile: false,
      createdAt: new Date('2026-04-06T12:00:00.000Z'),
    };

    mocks.dogRepo.findById.mockResolvedValue(dog);
    mocks.prismaDogRepo.findById.mockResolvedValue(dog);
    mocks.weightRecordRepo.create.mockResolvedValue(record);
    // 真实实现内部会吞掉异常，这里模拟「即便它抛了」也不该冒泡
    mocks.weightGoalPlanService.applyWeighIn.mockRejectedValueOnce(
      new Error('plan exploded'),
    );

    const service = new WeightRecordService(
      mocks.weightRecordRepo as any,
      mocks.dogRepo as any,
      mocks.prismaDogRepo as any,
      mocks.weightGoalPlanService as any,
    );

    await expect(
      service.create('customer-1', {
        dogId: dog.id,
        recordDate: '2026-04-06',
        weightKg: 6.5,
      }),
    ).resolves.toEqual(record);
  });

  it('编辑体重记录会更新数据、按需同步档案体重并重算体重管理计划', async () => {
    const mocks = createMocks();
    const dog = createDog();
    const existing = {
      id: 'record-1',
      dogId: dog.id,
      recordDate: new Date('2026-04-06'),
      weightKg: 6.5,
      note: null,
      syncedToProfile: false,
      createdAt: new Date('2026-04-06T12:00:00.000Z'),
    };
    const updated = {
      ...existing,
      weightKg: 6.2,
      note: '早起空腹',
      syncedToProfile: true,
    };

    mocks.weightRecordRepo.findById.mockResolvedValue(existing);
    mocks.dogRepo.findById.mockResolvedValue(dog);
    mocks.weightRecordRepo.update.mockResolvedValue(updated);

    const service = new WeightRecordService(
      mocks.weightRecordRepo as any,
      mocks.dogRepo as any,
      mocks.prismaDogRepo as any,
      mocks.weightGoalPlanService as any,
    );

    const result = await service.update('customer-1', 'record-1', {
      weightKg: 6.2,
      note: '早起空腹',
      syncedToProfile: true,
    });

    expect(result.weightKg).toBe(6.2);
    expect(mocks.dogRepo.save).toHaveBeenCalled();
    expect(mocks.weightGoalPlanService.recalibrateAfterWeightMutation).toHaveBeenCalledWith(dog.id);
  });

  it('删除体重记录后会触发体重管理计划重算', async () => {
    const mocks = createMocks();
    const dog = createDog();
    mocks.weightRecordRepo.findById.mockResolvedValue({
      id: 'record-1',
      dogId: dog.id,
      recordDate: new Date('2026-04-06'),
      weightKg: 6.5,
      note: null,
      syncedToProfile: false,
      createdAt: new Date('2026-04-06T12:00:00.000Z'),
    });
    mocks.dogRepo.findById.mockResolvedValue(dog);

    const service = new WeightRecordService(
      mocks.weightRecordRepo as any,
      mocks.dogRepo as any,
      mocks.prismaDogRepo as any,
      mocks.weightGoalPlanService as any,
    );

    await service.delete('customer-1', 'record-1');

    expect(mocks.weightRecordRepo.delete).toHaveBeenCalledWith('record-1');
    expect(mocks.weightGoalPlanService.recalibrateAfterWeightMutation).toHaveBeenCalledWith(dog.id);
  });

  it('V3.0 自动对齐：删除最新体重记录后自动将档案当前体重回退到上一条有效记录', async () => {
    const mocks = createMocks();
    const dog = createDog();
    dog.updateProfile({ currentWeightKg: 7.2 });

    mocks.weightRecordRepo.findById.mockResolvedValue({
      id: 'record-new',
      dogId: dog.id,
      recordDate: new Date('2026-12-26'),
      weightKg: 7.2,
      note: null,
      syncedToProfile: true,
      createdAt: new Date('2026-12-26T08:00:00Z'),
    });
    mocks.dogRepo.findById.mockResolvedValue(dog);
    mocks.weightRecordRepo.findByDogId.mockResolvedValue({
      records: [
        {
          id: 'record-prev',
          dogId: dog.id,
          recordDate: new Date('2026-12-18'),
          weightKg: 6.7,
          note: null,
          syncedToProfile: true,
          createdAt: new Date('2026-12-18T08:00:00Z'),
        },
      ],
      total: 1,
    });

    const service = new WeightRecordService(
      mocks.weightRecordRepo as any,
      mocks.dogRepo as any,
      mocks.prismaDogRepo as any,
      mocks.weightGoalPlanService as any,
    );

    await service.delete('customer-1', 'record-new');

    expect(dog.currentWeightKg).toBe(6.7);
    expect(mocks.dogRepo.save).toHaveBeenCalledWith(dog);
  });

  it('补录历史旧体重时不触发 applyWeighIn，改走 recalibrateAfterWeightMutation，不倒写计划基准', async () => {
    const mocks = createMocks();
    const dog = createDog();
    mocks.dogRepo.findById.mockResolvedValue(dog);
    mocks.prismaDogRepo.findById.mockResolvedValue(dog);
    mocks.weightRecordRepo.findByDogId.mockResolvedValue({
      records: [
        {
          id: 'record-latest',
          dogId: dog.id,
          recordDate: new Date('2026-12-26'),
          weightKg: 7.0,
          note: null,
          syncedToProfile: true,
          createdAt: new Date('2026-12-26T08:00:00Z'),
        },
      ],
      total: 1,
    });
    mocks.weightRecordRepo.create.mockResolvedValue({
      id: 'record-old',
      dogId: dog.id,
      recordDate: new Date('2026-10-01'),
      weightKg: 7.5,
      note: '补录',
      syncedToProfile: false,
      createdAt: new Date('2026-12-27T08:00:00Z'),
    });

    const service = new WeightRecordService(
      mocks.weightRecordRepo as any,
      mocks.dogRepo as any,
      mocks.prismaDogRepo as any,
      mocks.weightGoalPlanService as any,
    );

    await service.create('customer-1', {
      dogId: dog.id,
      recordDate: '2026-10-01',
      weightKg: 7.5,
    });

    expect(mocks.weightGoalPlanService.applyWeighIn).not.toHaveBeenCalled();
    expect(mocks.weightGoalPlanService.recalibrateAfterWeightMutation).toHaveBeenCalledWith(dog.id);
  });

  it('编辑最新体重记录将日期改早且传 syncedToProfile=false 时，仍自动回退档案体重到新的最新记录', async () => {
    const mocks = createMocks();
    const dog = createDog();
    dog.updateProfile({ currentWeightKg: 7.2 });

    mocks.weightRecordRepo.findById.mockResolvedValue({
      id: 'record-1',
      dogId: dog.id,
      recordDate: new Date('2026-12-26'),
      weightKg: 7.2,
      note: null,
      syncedToProfile: true,
      createdAt: new Date('2026-12-26T08:00:00Z'),
    });
    mocks.dogRepo.findById.mockResolvedValue(dog);
    mocks.weightRecordRepo.update.mockResolvedValue({
      id: 'record-1',
      dogId: dog.id,
      recordDate: new Date('2026-12-10'),
      weightKg: 7.2,
      note: null,
      syncedToProfile: false,
      createdAt: new Date('2026-12-26T08:00:00Z'),
    });
    mocks.weightRecordRepo.findByDogId.mockResolvedValue({
      records: [
        {
          id: 'record-2',
          dogId: dog.id,
          recordDate: new Date('2026-12-20'),
          weightKg: 6.9,
          note: null,
          syncedToProfile: true,
          createdAt: new Date('2026-12-20T08:00:00Z'),
        },
      ],
      total: 1,
    });

    const service = new WeightRecordService(
      mocks.weightRecordRepo as any,
      mocks.dogRepo as any,
      mocks.prismaDogRepo as any,
      mocks.weightGoalPlanService as any,
    );

    await service.update('customer-1', 'record-1', {
      recordDate: '2026-12-10',
      weightKg: 7.2,
      syncedToProfile: false,
    });

    expect(dog.currentWeightKg).toBe(6.9);
    expect(mocks.dogRepo.save).toHaveBeenCalledWith(dog);
  });
});
