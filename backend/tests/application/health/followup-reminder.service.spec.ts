import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { FollowUpReminderService } from '../../../src/application/health/followup-reminder.service';

describe('FollowUpReminderService', () => {
  const buildService = () => {
    const medicalRecordsList = [
      {
        id: 'rec-real',
        dogId: 'dog-1',
        diagnosis: '轻度胰腺炎',
        chiefComplaint: '软便',
        hospitalName: '芭比堂动物医院',
        medications: ['奥美拉唑'],
        followUpDate: new Date('2026-12-12T00:00:00+08:00'),
        dog: {
          id: 'dog-1',
          name: '豆包',
          ownerId: 'cust-1',
          deletedAt: null,
          owner: { id: 'cust-1', wechatOpenid: 'openid_123' },
        },
      },
      {
        id: 'rec-placeholder',
        dogId: 'dog-1',
        diagnosis: '既往软便',
        chiefComplaint: '定制食谱时提供',
        hospitalName: null,
        medications: [],
        followUpDate: new Date('2026-12-12T00:00:00+08:00'),
        dog: {
          id: 'dog-1',
          name: '豆包',
          ownerId: 'cust-1',
          deletedAt: null,
          owner: { id: 'cust-1', wechatOpenid: 'openid_123' },
        },
      },
    ];

    const prisma: any = {
      globalConfig: {
        findUnique: jest.fn().mockResolvedValue({
          wechatTemplateFollowUpReminder: 'tmpl_followup_custom',
          wechatTemplateVaccineReminder: 'tmpl_vaccine_fallback',
        }),
      },
      supplementShopConfig: {
        findUnique: jest.fn().mockResolvedValue({
          wechatTemplateScheduled: 'tmpl_shop_fallback',
        }),
      },
      dog: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'dog-1',
            name: '豆包',
            ownerId: 'cust-1',
            medicalRecords: medicalRecordsList,
          },
        ]),
        findUnique: jest.fn().mockResolvedValue({
          id: 'dog-1',
          name: '豆包',
          ownerId: 'cust-1',
        }),
      },
      medicalRecord: {
        findMany: jest.fn().mockResolvedValue(medicalRecordsList),
      },
      followUpReminderSubscription: {
        findMany: jest.fn().mockResolvedValue([
          { dogId: 'dog-1', remainingQuota: 2 },
        ]),
        findUnique: jest.fn().mockResolvedValue({
          id: 'sub-1',
          remainingQuota: 2,
          templateId: 'tmpl_followup_custom',
        }),
        upsert: jest.fn().mockResolvedValue({
          id: 'sub-1',
          dogId: 'dog-1',
          remainingQuota: 3,
          totalAccepted: 3,
          templateId: 'tmpl_followup_custom',
        }),
        update: jest.fn().mockResolvedValue({}),
      },
      followUpReminderLog: {
        findUnique: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockResolvedValue({ id: 'log-1' }),
        update: jest.fn().mockResolvedValue({}),
      },
    };

    const customerMessageService: any = {
      send: jest.fn().mockResolvedValue(true),
    };
    const wechatService: any = {
      sendSubscriptionMessage: jest.fn().mockResolvedValue({ success: true }),
    };

    const service = new FollowUpReminderService(
      prisma,
      customerMessageService,
      wechatService,
    );
    return { service, prisma, customerMessageService, wechatService };
  };

  it('resolveTemplateId 优先读取复诊专属模板并回退疫苗/店铺模板', async () => {
    const { service, prisma } = buildService();
    await expect(service.resolveTemplateId()).resolves.toBe(
      'tmpl_followup_custom',
    );

    prisma.globalConfig.findUnique.mockResolvedValueOnce({
      wechatTemplateFollowUpReminder: null,
      wechatTemplateVaccineReminder: 'tmpl_vaccine_fallback',
    });
    await expect(service.resolveTemplateId()).resolves.toBe(
      'tmpl_vaccine_fallback',
    );
  });

  it('getCustomerSummary 过滤定制占位病历并返回待复诊条目', async () => {
    const { service } = buildService();
    const now = new Date('2026-12-11T10:00:00+08:00');
    const summary = await service.getCustomerSummary('cust-1', now);

    expect(summary.templateId).toBe('tmpl_followup_custom');
    expect(summary.items).toHaveLength(1);
    expect(summary.items[0]).toMatchObject({
      medicalRecordId: 'rec-real',
      dogId: 'dog-1',
      diagnosis: '轻度胰腺炎',
      hospitalName: '芭比堂动物医院',
      followUpDate: '2026-12-12',
      daysUntil: 1,
      remainingQuota: 2,
    });
  });

  it('recordSubscription 校验归属并拒绝非主人或无狗档案的操作', async () => {
    const { service, prisma } = buildService();

    await expect(
      service.recordSubscription('other-cust', 'dog-1', { accepted: true }),
    ).rejects.toThrow(ForbiddenException);

    prisma.dog.findUnique.mockResolvedValueOnce(null);
    await expect(
      service.recordSubscription('cust-1', 'missing-dog', { accepted: true }),
    ).rejects.toThrow(NotFoundException);

    const res = await service.recordSubscription('cust-1', 'dog-1', {
      accepted: true,
      templateId: 'tmpl_followup_custom',
    });
    expect(res.remainingQuota).toBe(3);
  });

  it('runDailyReminders 使用 YYYY-MM-DD HH:mm:ss 格式发送 time3 并幂等去重', async () => {
    const { service, prisma, customerMessageService, wechatService } =
      buildService();
    const now = new Date('2026-12-11T09:30:00+08:00');

    const result = await service.runDailyReminders({ now });
    expect(result.sentInApp).toBe(1);
    expect(result.sentWechat).toBe(1);

    expect(customerMessageService.send).toHaveBeenCalledWith(
      expect.objectContaining({
        category: 'HEALTH',
        linkType: 'MEDICAL_FOLLOWUP',
        linkId: 'dog-1:rec-real',
      }),
    );

    expect(wechatService.sendSubscriptionMessage).toHaveBeenCalledTimes(1);
    expect(wechatService.sendSubscriptionMessage.mock.calls[0][0].data.time3).toEqual({
      value: '2026-12-12 09:00:00',
    });

    // 已存在日志时自动幂等跳过，不重复发送
    prisma.followUpReminderLog.findUnique.mockResolvedValueOnce({
      id: 'log-1',
      inAppSent: true,
      wechatSent: true,
    });
    wechatService.sendSubscriptionMessage.mockClear();
    const dupResult = await service.runDailyReminders({ now });
    expect(dupResult.deduped).toBeGreaterThanOrEqual(1);
    expect(wechatService.sendSubscriptionMessage).not.toHaveBeenCalled();

    // 并发唯一索引冲突时同样幂等跳过
    prisma.followUpReminderLog.findUnique.mockResolvedValueOnce(null);
    prisma.followUpReminderLog.create.mockRejectedValueOnce({ code: 'P2002' });
    const raceResult = await service.runDailyReminders({ now });
    expect(raceResult.deduped).toBeGreaterThanOrEqual(1);
    expect(wechatService.sendSubscriptionMessage).not.toHaveBeenCalled();
  });
});
