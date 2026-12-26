import {
  WeightGoalReminderService,
  getBeijingDateAndHour,
} from '../../../src/application/health/weight-goal-reminder.service';

describe('WeightGoalReminderService', () => {
  const DAY = 24 * 60 * 60 * 1000;
  // 北京时间 2026-12-11 09:00:00（UTC 01:00）
  const BEIJING_9AM = new Date('2026-12-11T01:00:00.000Z');
  // 北京时间 2026-12-11 10:00:00（UTC 02:00）
  const BEIJING_10AM = new Date('2026-12-11T02:00:00.000Z');

  function createHarness(plans: any[] = [], opts: { wechatResult?: any; templateId?: string | null } = {}) {
    const prisma = {
      globalConfig: {
        findUnique: jest.fn().mockResolvedValue({
          wechatTemplateWeightReminder:
            opts.templateId !== undefined ? opts.templateId : 'tpl-weight-1',
        }),
      },
      supplementShopConfig: {
        findUnique: jest.fn().mockResolvedValue(null),
      },
      weightGoalPlan: {
        findMany: jest.fn().mockResolvedValue(plans),
        update: jest.fn().mockResolvedValue({}),
      },
      weightGoalReminderLog: {
        findUnique: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockResolvedValue({ id: 'log-1' }),
      },
    } as any;

    const customerMessageService = {
      send: jest.fn().mockResolvedValue(true),
    } as any;

    const wechatService = {
      sendSubscriptionMessage: jest.fn().mockResolvedValue(
        opts.wechatResult ?? { success: true, msgid: 'msg-1' },
      ),
    } as any;

    const service = new WeightGoalReminderService(
      prisma,
      customerMessageService,
      wechatService,
    );

    return { prisma, customerMessageService, wechatService, service };
  }

  function makePlan(overrides: Record<string, any> = {}) {
    return {
      id: 'plan-1',
      dogId: 'dog-1',
      direction: 'LOSS',
      status: 'ACTIVE',
      isApplied: true,
      targetWeightKg: 12,
      currentKcal: 480,
      startDate: new Date(BEIJING_9AM.getTime() - 21 * DAY),
      lastWeighInDate: new Date(BEIJING_9AM.getTime() - 7 * DAY),
      maintenanceStartedAt: null,
      remindEnabled: true,
      remindHour: 9,
      remindWechatQuota: 2,
      lastReminderSentAt: null,
      prePauseWarnedAt: null,
      dog: {
        id: 'dog-1',
        name: '面包',
        ownerId: 'cust-1',
        owner: {
          id: 'cust-1',
          wechatOpenid: 'openid-1',
        },
      },
      ...overrides,
    };
  }

  it('正确解析北京时间日期与小时', () => {
    expect(getBeijingDateAndHour(BEIJING_9AM)).toEqual({
      dateText: '2026-12-11',
      hour: 9,
    });
  });

  it('进行中计划满 7 天且命中用户设置的北京时间小时 → 写日志 ACTIVE_7D、发站内信、推微信并扣减配额', async () => {
    const plan = makePlan({
      status: 'ACTIVE',
      lastWeighInDate: new Date(BEIJING_9AM.getTime() - 7 * DAY),
      remindHour: 9,
      remindWechatQuota: 2,
    });
    const { prisma, customerMessageService, wechatService, service } =
      createHarness([plan]);

    const res = await service.runHourlyChecks({ now: BEIJING_9AM });

    expect(res.triggered).toBe(1);
    expect(res.sentInApp).toBe(1);
    expect(res.sentWechat).toBe(1);
    expect(customerMessageService.send).toHaveBeenCalledWith(
      expect.objectContaining({
        customerId: 'cust-1',
        category: 'HEALTH',
        linkType: 'WEIGHT',
        linkId: 'dog-1',
      }),
    );
    expect(wechatService.sendSubscriptionMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        touser: 'openid-1',
        template_id: 'tpl-weight-1',
        data: expect.objectContaining({
          time3: { value: '2026-12-11 09:00' },
        }),
      }),
    );
    expect(prisma.weightGoalReminderLog.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        planId: 'plan-1',
        triggerType: 'ACTIVE_7D',
        triggerKey: '2026-12-11',
        inAppSent: true,
        wechatSent: true,
      }),
    });
    expect(prisma.weightGoalPlan.update).toHaveBeenCalledWith({
      where: { id: 'plan-1' },
      data: expect.objectContaining({
        remindWechatQuota: 1,
        lastReminderSentAt: BEIJING_9AM,
      }),
    });
  });

  it('维持期计划满 15 天且命中用户小时 → 发 MAINTENANCE_15D 提醒', async () => {
    const plan = makePlan({
      status: 'MAINTENANCE',
      lastWeighInDate: new Date(BEIJING_9AM.getTime() - 15 * DAY),
      maintenanceStartedAt: new Date(BEIJING_9AM.getTime() - 20 * DAY),
      remindWechatQuota: 0,
    });
    const { prisma, customerMessageService, wechatService, service } =
      createHarness([plan]);

    const res = await service.runHourlyChecks({ now: BEIJING_9AM });

    expect(res.triggered).toBe(1);
    expect(res.sentInApp).toBe(1);
    expect(res.sentWechat).toBe(0);
    expect(wechatService.sendSubscriptionMessage).not.toHaveBeenCalled();
    expect(customerMessageService.send).toHaveBeenCalledWith(
      expect.objectContaining({
        title: expect.stringContaining('维持期'),
      }),
    );
    expect(prisma.weightGoalReminderLog.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        triggerType: 'MAINTENANCE_15D',
        triggerKey: '2026-12-11',
      }),
    });
  });

  it('小时不匹配或当日已有同键日志时跳过 / 去重，且周期内不重复刷屏', async () => {
    const plan = makePlan({ remindHour: 9 });
    const wrongHour = createHarness([plan]);
    const res1 = await wrongHour.service.runHourlyChecks({ now: BEIJING_10AM });
    expect(res1.triggered).toBe(0);
    expect(wrongHour.customerMessageService.send).not.toHaveBeenCalled();

    const dedup = createHarness([plan]);
    dedup.prisma.weightGoalReminderLog.findUnique.mockResolvedValue({ id: 'existing' });
    const res2 = await dedup.service.runHourlyChecks({ now: BEIJING_9AM });
    expect(res2.deduped).toBe(1);
    expect(dedup.customerMessageService.send).not.toHaveBeenCalled();

    const recentSent = createHarness([
      makePlan({
        lastWeighInDate: new Date(BEIJING_9AM.getTime() - 10 * DAY),
        lastReminderSentAt: new Date(BEIJING_9AM.getTime() - 3 * DAY),
      }),
    ]);
    const res3 = await recentSent.service.runHourlyChecks({ now: BEIJING_9AM });
    expect(res3.triggered).toBe(0);
  });

  it('进行中计划满 7 周未称重但未满 8 周 → 发送 PRE_PAUSE_7W 预警并记录 prePauseWarnedAt', async () => {
    const plan = makePlan({
      status: 'ACTIVE',
      remindEnabled: false,
      remindHour: 9,
      lastWeighInDate: new Date(BEIJING_9AM.getTime() - 50 * DAY), // ~7.1 周
      prePauseWarnedAt: null,
    });
    const { prisma, customerMessageService, service } = createHarness([plan]);

    const res = await service.runHourlyChecks({ now: BEIJING_9AM });

    expect(res.triggered).toBe(1);
    expect(res.sentInApp).toBe(1);
    expect(customerMessageService.send).toHaveBeenCalledWith(
      expect.objectContaining({
        title: expect.stringContaining('即将暂停'),
      }),
    );
    expect(prisma.weightGoalReminderLog.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        triggerType: 'PRE_PAUSE_7W',
        triggerKey: '2026-12-11',
      }),
    });
    expect(prisma.weightGoalPlan.update).toHaveBeenCalledWith({
      where: { id: 'plan-1' },
      data: expect.objectContaining({
        prePauseWarnedAt: BEIJING_9AM,
      }),
    });
  });

  it('进行中计划连续 8 周未称重 → 自动转 PAUSED 且关闭全站热量覆盖（isApplied = false），并写回扣减后的微信配额', async () => {
    const plan = makePlan({
      status: 'ACTIVE',
      isApplied: true,
      remindWechatQuota: 2,
      lastWeighInDate: new Date(BEIJING_9AM.getTime() - 57 * DAY), // > 8 周
    });
    const { prisma, customerMessageService, wechatService, service } =
      createHarness([plan]);

    const res = await service.runHourlyChecks({ now: BEIJING_9AM });

    expect(res.autoPaused).toBe(1);
    expect(res.sentInApp).toBe(1);
    expect(res.sentWechat).toBe(1);
    expect(prisma.weightGoalPlan.update).toHaveBeenCalledWith({
      where: { id: 'plan-1' },
      data: expect.objectContaining({
        status: 'PAUSED',
        isApplied: false,
        pausedAt: BEIJING_9AM,
        pausedReason: '连续 8 周没有称重',
      }),
    });
    expect(wechatService.sendSubscriptionMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        template_id: 'tpl-weight-1',
        data: {
          thing1: { value: '面包' },
          thing2: { value: '体重计划已自动暂停' },
          time3: { value: '2026-12-11 09:00' },
          thing4: { value: '记录新体重可随时恢复计划' },
        },
      }),
    );
    expect(prisma.weightGoalPlan.update).toHaveBeenCalledWith({
      where: { id: 'plan-1' },
      data: { remindWechatQuota: 1 },
    });
    expect(customerMessageService.send).toHaveBeenCalledWith(
      expect.objectContaining({
        title: expect.stringContaining('自动暂停'),
      }),
    );
  });

  it('第 8 周自动暂停遇到微信拒收 43101 时将 remindWechatQuota 清零写回', async () => {
    const plan = makePlan({
      status: 'ACTIVE',
      isApplied: true,
      remindWechatQuota: 3,
      lastWeighInDate: new Date(BEIJING_9AM.getTime() - 57 * DAY),
    });
    const { prisma, service } = createHarness([plan], {
      wechatResult: { success: false, error: '43101 - user refuse to accept' },
    });

    await service.runHourlyChecks({ now: BEIJING_9AM });

    expect(prisma.weightGoalPlan.update).toHaveBeenCalledWith({
      where: { id: 'plan-1' },
      data: { remindWechatQuota: 0 },
    });
  });

  it('维持期满 3 个月自动结项（COMPLETED）→ 发送站内祝贺消息（HEALTH / WEIGHT）并写入结项记录（防重复）', async () => {
    const plan = makePlan({
      status: 'MAINTENANCE',
      isApplied: true,
      targetWeightKg: 12,
      maintenanceStartedAt: new Date(BEIJING_9AM.getTime() - 95 * DAY),
    });
    const { prisma, customerMessageService, wechatService, service } =
      createHarness([plan]);

    const res = await service.runHourlyChecks({ now: BEIJING_9AM });

    expect(res.completedMaintenance).toBe(1);
    expect(res.sentInApp).toBe(1);
    expect(prisma.weightGoalPlan.update).toHaveBeenCalledWith({
      where: { id: 'plan-1' },
      data: expect.objectContaining({
        status: 'COMPLETED',
        isApplied: false,
        completedAt: BEIJING_9AM,
      }),
    });
    expect(customerMessageService.send).toHaveBeenCalledWith({
      customerId: 'cust-1',
      category: 'HEALTH',
      title: expect.stringContaining('维持期'),
      body: expect.stringContaining('恢复日常维持热量'),
      linkType: 'WEIGHT',
      linkId: 'dog-1',
    });
    expect(prisma.weightGoalReminderLog.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        customerId: 'cust-1',
        dogId: 'dog-1',
        planId: 'plan-1',
        triggerType: 'MAINTENANCE_COMPLETED',
        triggerKey: '2026-12-11',
        inAppSent: true,
        wechatSent: false,
      }),
    });
    expect(wechatService.sendSubscriptionMessage).not.toHaveBeenCalled();

    // 同一天已有结项日志时不再重复发站内信
    prisma.weightGoalReminderLog.findUnique.mockResolvedValueOnce({ id: 'done-1' });
    customerMessageService.send.mockClear();
    prisma.weightGoalReminderLog.create.mockClear();
    await service.runHourlyChecks({ now: BEIJING_9AM });
    expect(customerMessageService.send).not.toHaveBeenCalled();
    expect(prisma.weightGoalReminderLog.create).not.toHaveBeenCalled();
  });

  it('幼犬温和控体态按期做 14 天肋骨复评（lastBcsReviewAt 较新），即使超 8 周未称重也不会被误判停更暂停', async () => {
    const { prisma, customerMessageService, wechatService, service } = createHarness([
      makePlan({
        planMode: 'PUPPY_BODY_CONDITION',
        // 上次称重在 70 天前，但 5 天前刚做过 14 天肋骨复评
        lastWeighInDate: new Date(BEIJING_9AM.getTime() - 70 * DAY),
        lastBcsReviewAt: new Date(BEIJING_9AM.getTime() - 5 * DAY),
        lastReminderSentAt: null,
      }),
    ]);

    const res = await service.runHourlyChecks({ now: BEIJING_9AM });

    expect(res.autoPaused).toBe(0);
    expect(res.triggered).toBe(0);
    expect(prisma.weightGoalPlan.update).not.toHaveBeenCalled();
    expect(customerMessageService.send).not.toHaveBeenCalled();
    expect(wechatService.sendSubscriptionMessage).not.toHaveBeenCalled();
  });
});
