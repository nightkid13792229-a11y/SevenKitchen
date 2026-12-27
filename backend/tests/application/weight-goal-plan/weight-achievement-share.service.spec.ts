import { ForbiddenException, GoneException, NotFoundException } from '@nestjs/common';
import { WeightAchievementShareService } from '../../../src/application/weight-goal-plan/weight-achievement-share.service';
import { WeightGoalDirection, WeightGoalPlanStatus } from '../../../src/domain/dog/enums';

describe('WeightAchievementShareService (V3.0 阶段三 · 脱敏体重成果公开快照)', () => {
  function createMocks() {
    const prisma: any = {
      weightRecord: {
        findMany: jest.fn().mockResolvedValue([
          { weightKg: 13.4, recordDate: new Date('2026-12-27T00:00:00Z') },
          { weightKg: 14.0, recordDate: new Date('2026-12-15T00:00:00Z') },
          { weightKg: 14.8, recordDate: new Date('2026-12-01T00:00:00Z') },
        ]),
      },
      weightGoalPlan: {
        findFirst: jest.fn().mockResolvedValue({
          direction: WeightGoalDirection.LOSS,
          planMode: 'STANDARD',
          status: WeightGoalPlanStatus.ACTIVE,
          startWeightKg: 14.8,
          targetWeightKg: 12.0,
          startDate: new Date('2026-12-01T00:00:00Z'),
          completedAt: null,
        }),
      },
      weightAchievementShare: {
        create: jest.fn().mockImplementation(async ({ data }) => ({
          id: 'share-1',
          ...data,
          createdAt: new Date('2026-12-27T08:00:00Z'),
          revokedAt: null,
        })),
        findUnique: jest.fn(),
        update: jest.fn().mockResolvedValue({}),
      },
    };
    const dogRepository: any = {
      findById: jest.fn().mockResolvedValue({
        id: 'dog-1',
        ownerId: 'cust-1',
        name: '豆豆',
        avatarUrl: 'https://cos.example.com/doudou.jpg',
        breedId: 'breed-1',
        currentWeightKg: 13.4,
        // 模拟不应被泄露的敏感字段
        medicalHistory: '糖尿病史',
        allergies: ['牛肉'],
        ownerPhone: '13800138000',
      }),
    };
    const dogBreedRepository: any = {
      findById: jest.fn().mockResolvedValue({ id: 'breed-1', name: '柯基' }),
    };
    const miniProgramCodeService: any = {
      generateSceneCode: jest.fn().mockResolvedValue('https://cos.example.com/wxacode.png'),
    };
    return { prisma, dogRepository, dogBreedRepository, miniProgramCodeService };
  }

  it('创建阶段达成快照时严格只含正向体重白名单字段，绝不泄露病历/过敏原/手机号，且 token <= 32 字符适配小程序码', async () => {
    const mocks = createMocks();
    const svc = new WeightAchievementShareService(
      mocks.prisma,
      mocks.dogRepository,
      mocks.dogBreedRepository,
      mocks.miniProgramCodeService,
    );

    const res = await svc.createShare('cust-1', 'dog-1');
    expect(res.token.length).toBeLessThanOrEqual(32);
    expect(res.momentType).toBe('MILESTONE');
    expect(res.snapshot.dogName).toBe('豆豆');
    expect(res.snapshot.badgeLabel).toBe('半程达成');
    expect(res.snapshot.headlineValue).toBe('-1.4 kg');
    expect(res.snapshot.progressPercent).toBe(50);
    expect(res.snapshot.curvePoints).toEqual([14.8, 14.0, 13.4]);
    expect(res.qrCodeUrl).toBe('https://cos.example.com/wxacode.png');
    expect(res.sharePath).toBe(`/pages/weight-goal-plan/share-landing?token=${res.token}`);

    // 确认不包含任何医疗或个人隐私字段
    const json = JSON.stringify(res.snapshot);
    expect(json).not.toContain('糖尿病');
    expect(json).not.toContain('牛肉');
    expect(json).not.toContain('13800138000');
  });

  it('小程序码生成失败时优雅降级，不影响分享快照创建与返回', async () => {
    const mocks = createMocks();
    mocks.miniProgramCodeService.generateSceneCode.mockRejectedValueOnce(new Error('wx network err'));
    const svc = new WeightAchievementShareService(
      mocks.prisma,
      mocks.dogRepository,
      mocks.dogBreedRepository,
      mocks.miniProgramCodeService,
    );

    const res = await svc.createShare('cust-1', 'dog-1', { momentType: 'DAILY_CHECKIN' });
    expect(res.momentType).toBe('DAILY_CHECKIN');
    expect(res.snapshot.headlineValue).toBe('13.4 kg');
    expect(res.qrCodeUrl).toBeNull();
  });

  it('非狗狗主人不能创建分享；公开读取对已撤销分享返回 GoneException，对不存在返回 NotFoundException', async () => {
    const mocks = createMocks();
    const svc = new WeightAchievementShareService(
      mocks.prisma,
      mocks.dogRepository,
      mocks.dogBreedRepository,
      mocks.miniProgramCodeService,
    );

    await expect(svc.createShare('other-cust', 'dog-1')).rejects.toThrow(ForbiddenException);

    mocks.prisma.weightAchievementShare.findUnique.mockResolvedValueOnce(null);
    await expect(svc.getPublicShare('missing-token')).rejects.toThrow(NotFoundException);

    mocks.prisma.weightAchievementShare.findUnique.mockResolvedValueOnce({
      id: 'share-1',
      token: 'revoked-token',
      momentType: 'DAILY_CHECKIN',
      snapshot: { dogName: '豆豆' },
      revokedAt: new Date(),
      createdAt: new Date(),
    });
    await expect(svc.getPublicShare('revoked-token')).rejects.toThrow(GoneException);
  });

  it('公开读取对快照再次做白名单投影，过滤任何历史异常脏字段', async () => {
    const mocks = createMocks();
    mocks.prisma.weightAchievementShare.findUnique.mockResolvedValueOnce({
      id: 'share-2',
      token: 'safe-token',
      momentType: 'GOAL_REACHED',
      qrCodeUrl: 'https://cos.example.com/code.png',
      createdAt: new Date('2026-12-27T08:00:00Z'),
      revokedAt: null,
      snapshot: {
        dogName: '豆豆',
        avatarUrl: 'https://cos.example.com/a.jpg',
        momentType: 'GOAL_REACHED',
        badgeLabel: '理想体态达成',
        headlineValue: '12.0 kg',
        subheadline: '历时 68 天 · 科学减重圆满达标',
        currentWeightKg: 12.0,
        curvePoints: [14.8, 13.4, 12.0],
        secretDiagnosis: 'MUST_NOT_LEAK',
      },
    });
    const svc = new WeightAchievementShareService(
      mocks.prisma,
      mocks.dogRepository,
      mocks.dogBreedRepository,
      mocks.miniProgramCodeService,
    );

    const view = await svc.getPublicShare('safe-token');
    expect(view.snapshot.dogName).toBe('豆豆');
    expect((view.snapshot as any).secretDiagnosis).toBeUndefined();
  });
});
