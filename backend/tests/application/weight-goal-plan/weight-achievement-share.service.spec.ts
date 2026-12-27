import { ForbiddenException, GoneException, NotFoundException } from '@nestjs/common';
import { WeightAchievementShareService } from '../../../src/application/weight-goal-plan/weight-achievement-share.service';
import { WeightGoalDirection, WeightGoalPlanStatus } from '../../../src/domain/dog/enums';

describe('WeightAchievementShareService (V3.0 阶段三质检增强 · 真实达成门禁 + 幂等复用 + 隐私白名单)', () => {
  function createMocks() {
    const prisma: any = {
      weightRecord: {
        findMany: jest.fn().mockResolvedValue([
          { weightKg: 13.4, recordDate: new Date('2026-12-27T00:00:00Z') },
          { weightKg: 14.0, recordDate: new Date('2026-12-15T00:00:00Z') },
          { weightKg: 14.8, recordDate: new Date('2026-12-01T00:00:00Z') },
          // 一年前计划外的旧低体重记录，应被计划起始日过滤掉
          { weightKg: 10.2, recordDate: new Date('2025-10-01T00:00:00Z') },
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
          lastBcsReviewAt: null,
        }),
      },
      weightAchievementShare: {
        findFirst: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockImplementation(async ({ data }) => ({
          id: 'share-1',
          ...data,
          createdAt: new Date('2026-12-27T08:00:00Z'),
          revokedAt: null,
        })),
        findUnique: jest.fn(),
        update: jest.fn().mockResolvedValue({}),
        updateMany: jest.fn().mockResolvedValue({ count: 2 }),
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
      getCodeUrl: jest.fn().mockResolvedValue('https://cos.example.com/home-code.png'),
    };
    return { prisma, dogRepository, dogBreedRepository, miniProgramCodeService };
  }

  it('创建阶段达成快照时严格只含白名单字段、过滤计划前旧体重，且 scene 指向正式版已有的 pages/home/index', async () => {
    const mocks = createMocks();
    const svc = new WeightAchievementShareService(
      mocks.prisma,
      mocks.dogRepository,
      mocks.dogBreedRepository,
      mocks.miniProgramCodeService,
    );

    const res = await svc.createShare('cust-1', 'dog-1');
    expect(res.token.length).toBeLessThanOrEqual(24);
    expect(res.momentType).toBe('MILESTONE');
    expect(res.availableMoments).toEqual(['DAILY_CHECKIN', 'MILESTONE']);
    expect(res.snapshot.badgeLabel).toBe('半程达成');
    expect(res.snapshot.headlineValue).toBe('-1.4 kg');
    expect(res.snapshot.progressPercent).toBe(50);
    // 2025 年的 10.2kg 计划前旧记录已被过滤
    expect(res.snapshot.curvePoints).toEqual([14.8, 14.0, 13.4]);

    const codeCall = mocks.miniProgramCodeService.generateSceneCode.mock.calls[0][0];
    expect(codeCall.page).toBe('pages/home/index');
    expect(codeCall.scene).toBe(`ws_${res.token}`);
    expect(codeCall.scene.length).toBeLessThanOrEqual(32);

    const json = JSON.stringify(res.snapshot);
    expect(json).not.toContain('糖尿病');
    expect(json).not.toContain('牛肉');
    expect(json).not.toContain('13800138000');
  });

  it('防虚假战报与防翻车门禁：未达标请求 GOAL_REACHED 自动降级，减重反涨秤禁止解锁 MILESTONE', async () => {
    const mocks = createMocks();
    const svc = new WeightAchievementShareService(
      mocks.prisma,
      mocks.dogRepository,
      mocks.dogBreedRepository,
      mocks.miniProgramCodeService,
    );

    // 当前进度 50%（未达 100%），强传 GOAL_REACHED 应降级为已解锁的最高档 MILESTONE，绝不伪造「理想体态达成」
    const downgraded = await svc.createShare('cust-1', 'dog-1', { momentType: 'GOAL_REACHED' });
    expect(downgraded.momentType).toBe('MILESTONE');
    expect(downgraded.snapshot.badgeLabel).not.toBe('理想体态达成');

    // 减重计划但体重反涨（14.8 -> 15.6）：仅解锁 DAILY_CHECKIN，强传 MILESTONE 自动降级为日常打卡，绝不出 +0.8 kg 海报
    mocks.prisma.weightRecord.findMany.mockResolvedValueOnce([
      { weightKg: 15.6, recordDate: new Date('2026-12-27T00:00:00Z') },
    ]);
    const gainBack = await svc.createShare('cust-1', 'dog-1', { momentType: 'MILESTONE' });
    expect(gainBack.availableMoments).toEqual(['DAILY_CHECKIN']);
    expect(gainBack.momentType).toBe('DAILY_CHECKIN');
    expect(gainBack.snapshot.headlineValue).toBe('15.6 kg');
  });

  it('幂等缓存复用：体重与进度未变时直接复用现有 token 与二维码，零重复调微信生码、零重复写库', async () => {
    const mocks = createMocks();
    const svc = new WeightAchievementShareService(
      mocks.prisma,
      mocks.dogRepository,
      mocks.dogBreedRepository,
      mocks.miniProgramCodeService,
    );

    const first = await svc.createShare('cust-1', 'dog-1', { momentType: 'DAILY_CHECKIN' });
    mocks.prisma.weightAchievementShare.findFirst.mockResolvedValueOnce({
      id: 'share-1',
      dogId: 'dog-1',
      token: first.token,
      momentType: 'DAILY_CHECKIN',
      snapshot: first.snapshot,
      qrCodeUrl: first.qrCodeUrl,
      createdAt: new Date(first.createdAt),
      revokedAt: null,
    });

    const second = await svc.createShare('cust-1', 'dog-1', { momentType: 'DAILY_CHECKIN' });
    expect(second.token).toBe(first.token);
    expect(mocks.miniProgramCodeService.generateSceneCode).toHaveBeenCalledTimes(1);
    expect(mocks.prisma.weightAchievementShare.create).toHaveBeenCalledTimes(1);
  });

  it('支持一键撤销该狗狗全部历史公开分享链接，并对公开读取兼容 ws_ 前缀与白名单二次过滤', async () => {
    const mocks = createMocks();
    const svc = new WeightAchievementShareService(
      mocks.prisma,
      mocks.dogRepository,
      mocks.dogBreedRepository,
      mocks.miniProgramCodeService,
    );

    const revoked = await svc.revokeAllSharesForDog('cust-1', 'dog-1');
    expect(revoked.revokedCount).toBe(2);
    await expect(svc.revokeAllSharesForDog('other-cust', 'dog-1')).rejects.toThrow(ForbiddenException);

    mocks.prisma.weightAchievementShare.findUnique.mockResolvedValueOnce({
      id: 'share-2',
      token: 'abc123token',
      momentType: 'GOAL_REACHED',
      qrCodeUrl: 'https://cos.example.com/code.png',
      createdAt: new Date('2026-12-27T08:00:00Z'),
      revokedAt: null,
      snapshot: {
        dogName: '豆豆',
        momentType: 'GOAL_REACHED',
        badgeLabel: '理想体态达成',
        headlineValue: '12.0 kg',
        subheadline: '历时 68 天 · 科学减重圆满达标',
        currentWeightKg: 12.0,
        curvePoints: [14.8, 13.4, 12.0],
        secretDiagnosis: 'MUST_NOT_LEAK',
      },
    });

    const view = await svc.getPublicShare('ws_abc123token');
    expect(view.token).toBe('abc123token');
    expect((view.snapshot as any).secretDiagnosis).toBeUndefined();

    mocks.prisma.weightAchievementShare.findUnique.mockResolvedValueOnce({
      id: 'share-3',
      token: 'revoked',
      momentType: 'DAILY_CHECKIN',
      snapshot: { dogName: '豆豆' },
      revokedAt: new Date(),
      createdAt: new Date(),
    });
    await expect(svc.getPublicShare('revoked')).rejects.toThrow(GoneException);

    mocks.prisma.weightAchievementShare.findUnique.mockResolvedValueOnce(null);
    await expect(svc.getPublicShare('missing')).rejects.toThrow(NotFoundException);
  });
});
