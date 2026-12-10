import {
  VaccineReminderService,
  buildReminderCopy,
  evaluateStepReminderTrigger,
} from '../../../src/application/health/vaccine-reminder.service';
import type { PlanStepDto } from '../../../src/domain/health/vaccine/plan-view';

describe('VaccineReminderService（三次提醒节奏与触达闭环）', () => {
  const makeStep = (overrides: Partial<PlanStepDto> = {}): PlanStepDto => ({
    key: 'core-booster-1',
    kind: 'core',
    kindLabel: '核心疫苗（犬瘟、细小、腺病毒）',
    kindShort: '核心疫苗',
    label: '加强（每 3 年）',
    layer: 'MUST',
    windowStart: '2026-12-20',
    windowEnd: '2026-12-27',
    status: 'UPCOMING',
    statusLabel: '待接种',
    titerable: true,
    products: ['卫佳伍', '宠必威优免康'],
    combo: null,
    ...overrides,
  });

  describe('三次提醒节奏判定（到期前 7 天 + 当天 + 逾期第 3 天）', () => {
    it('距离起针日 8 天时不触发；距离 7 天时触发 BEFORE_7D', () => {
      const step = makeStep({ windowStart: '2026-12-20', windowEnd: '2026-12-27' });
      expect(evaluateStepReminderTrigger(step, '2026-12-12')).toBeNull();

      const hit = evaluateStepReminderTrigger(step, '2026-12-13');
      expect(hit?.triggerType).toBe('BEFORE_7D');
      expect(hit?.daysUntilWindow).toBe(7);
      expect(hit?.anchorWindowStart).toBe('2026-12-20');
    });

    it('窗口当天触发 DUE_DAY', () => {
      const step = makeStep({
        windowStart: '2026-12-20',
        windowEnd: '2026-12-27',
        status: 'DUE',
      });
      const hit = evaluateStepReminderTrigger(step, '2026-12-20');
      expect(hit?.triggerType).toBe('DUE_DAY');
    });

    it('窗口结束第 1~2 天不触发，逾期第 3 天触发 OVERDUE_3D', () => {
      const step = makeStep({
        windowStart: '2026-12-20',
        windowEnd: '2026-12-27',
        status: 'OVERDUE',
      });
      expect(evaluateStepReminderTrigger(step, '2026-12-28')).toBeNull();
      expect(evaluateStepReminderTrigger(step, '2026-12-29')).toBeNull();

      const hit = evaluateStepReminderTrigger(step, '2026-12-30');
      expect(hit?.triggerType).toBe('OVERDUE_3D');
      expect(hit?.daysPastEnd).toBe(3);
    });

    it('挪到今天的逾期步骤使用原 missedWindowStart 作为稳定去重锚点', () => {
      const step = makeStep({
        windowStart: '2026-12-30',
        windowEnd: '2027-01-06',
        missedWindowStart: '2026-12-01',
        missedWindowEnd: '2026-12-15',
        status: 'OVERDUE',
      });
      const hit = evaluateStepReminderTrigger(step, '2026-12-30');
      expect(hit?.triggerType).toBe('OVERDUE_3D');
      expect(hit?.anchorWindowStart).toBe('2026-12-01');
    });

    it('已完成或抗体检测已覆盖的步骤永不触发', () => {
      expect(
        evaluateStepReminderTrigger(makeStep({ status: 'DONE' }), '2026-12-20'),
      ).toBeNull();
      expect(
        evaluateStepReminderTrigger(
          makeStep({
            status: 'UPCOMING',
            titer: { testedAt: '2026-11-01', nextReviewAt: '2027-11-01' },
          }),
          '2026-12-20',
        ),
      ).toBeNull();
    });
  });

  describe('每日定时扫描、站内消息 + 微信订阅消息、严格去重', () => {
    function createMocks() {
      const logs = new Map<string, any>();
      const subscription = {
        id: 'sub-1',
        customerId: 'cust-1',
        dogId: 'dog-1',
        templateId: 'tpl-vaccine-1',
        remainingQuota: 2,
        totalAccepted: 2,
      };

      const prisma = {
        globalConfig: {
          findUnique: jest.fn().mockResolvedValue({
            vaccineFeatureEnabled: true,
            wechatTemplateVaccineReminder: 'tpl-vaccine-1',
          }),
        },
        supplementShopConfig: {
          findUnique: jest.fn().mockResolvedValue({
            wechatTemplateScheduled: 'tpl-fallback',
          }),
        },
        dog: {
          findMany: jest.fn().mockResolvedValue([
            {
              id: 'dog-1',
              ownerId: 'cust-1',
              name: '豆豆',
              birthday: new Date('2025-10-01T00:00:00.000Z'),
              owner: { id: 'cust-1', wechatOpenid: 'openid-1' },
              vaccineRecords: [
                {
                  id: 'v1',
                  vaccineName: '瑞比克',
                  vaccinationDate: new Date('2026-01-10T00:00:00.000Z'),
                  kinds: ['rabies'],
                  components: ['rabies'],
                  createdAt: new Date('2026-01-10T00:00:00.000Z'),
                },
                {
                  id: 'v2',
                  vaccineName: '卫佳伍',
                  vaccinationDate: new Date('2026-02-01T00:00:00.000Z'),
                  kinds: ['core'],
                  components: ['cdv', 'cpv', 'cav', 'cpi'],
                  createdAt: new Date('2026-02-01T00:00:00.000Z'),
                },
              ],
              vaccineDecisions: [
                {
                  kind: 'lepto',
                  decision: 'SKIP',
                  reason: 'STOPPED',
                  snoozeUntil: null,
                },
              ],
              antibodyTests: [],
              vaccineReminderSubscriptions: [subscription],
            },
          ]),
          findUnique: jest.fn().mockResolvedValue({
            id: 'dog-1',
            ownerId: 'cust-1',
            name: '豆豆',
          }),
        },
        vaccineReminderSubscription: {
          upsert: jest.fn().mockResolvedValue({
            ...subscription,
            remainingQuota: 3,
            totalAccepted: 3,
          }),
          update: jest.fn().mockImplementation(({ data }: any) => {
            subscription.remainingQuota = data.remainingQuota;
            return Promise.resolve(subscription);
          }),
          findUnique: jest.fn().mockResolvedValue(subscription),
        },
        vaccineReminderLog: {
          findUnique: jest.fn().mockImplementation(({ where }: any) => {
            const k = where.dogId_kind_windowStart_triggerType;
            return Promise.resolve(
              logs.get(`${k.dogId}|${k.kind}|${k.windowStart}|${k.triggerType}`) ?? null,
            );
          }),
          create: jest.fn().mockImplementation(({ data }: any) => {
            logs.set(
              `${data.dogId}|${data.kind}|${data.windowStart}|${data.triggerType}`,
              data,
            );
            return Promise.resolve(data);
          }),
        },
      } as any;

      const customerMessageService = {
        send: jest.fn().mockResolvedValue(true),
      } as any;
      const wechatService = {
        sendSubscriptionMessage: jest.fn().mockResolvedValue({ errcode: 0 }),
      } as any;

      return { prisma, customerMessageService, wechatService, subscription };
    }

    it('命中到期前 7 天时：写站内消息 + 发微信订阅消息 + 扣减配额 + 重复跑严格去重', async () => {
      const { prisma, customerMessageService, wechatService, subscription } =
        createMocks();
      const service = new VaccineReminderService(
        prisma,
        customerMessageService,
        wechatService,
      );

      // 狂犬 2026-01-10 打过，1 年后 2027-01-10 到期；2027-01-03 距到期正好 7 天
      const now = new Date('2027-01-03T01:30:00.000Z'); // 北京时间 09:30
      const first = await service.runDailyReminders({ now });

      expect(first.scanned).toBe(1);
      expect(first.sentInApp).toBeGreaterThanOrEqual(1);
      expect(first.sentWechat).toBeGreaterThanOrEqual(1);
      expect(customerMessageService.send).toHaveBeenCalledWith(
        expect.objectContaining({
          customerId: 'cust-1',
          category: 'HEALTH',
          linkType: 'VACCINE',
          linkId: 'dog-1',
        }),
      );
      expect(wechatService.sendSubscriptionMessage).toHaveBeenCalledWith(
        expect.objectContaining({
          touser: 'openid-1',
          template_id: 'tpl-vaccine-1',
          page: 'pages/dog-profile-health/index?dogId=dog-1&tab=vaccine',
        }),
      );
      expect(subscription.remainingQuota).toBeLessThan(2);

      // 同一天再跑一次，必须全部去重，不重复发任何通知
      const second = await service.runDailyReminders({ now });
      expect(second.sentInApp).toBe(0);
      expect(second.sentWechat).toBe(0);
      expect(second.deduped).toBeGreaterThanOrEqual(1);
    });

    it('顾客点允许后配额 +1 并返回模板 ID', async () => {
      const { prisma, customerMessageService, wechatService } = createMocks();
      const service = new VaccineReminderService(
        prisma,
        customerMessageService,
        wechatService,
      );

      const res = await service.recordSubscription('cust-1', 'dog-1', {
        accepted: true,
      });
      expect(res.subscribed).toBe(true);
      expect(res.remainingQuota).toBe(3);
      expect(res.templateId).toBe('tpl-vaccine-1');
    });

    it('未配置独立疫苗模板时，自动回退到已配好的养宠日历模板', async () => {
      const { prisma, customerMessageService, wechatService } = createMocks();
      prisma.globalConfig.findUnique.mockResolvedValue({
        vaccineFeatureEnabled: true,
        wechatTemplateVaccineReminder: null,
      });
      const service = new VaccineReminderService(
        prisma,
        customerMessageService,
        wechatService,
      );
      await expect(service.resolveTemplateId()).resolves.toBe('tpl-fallback');
    });

    it('0 记录成犬逾期文案温和引导拍照补录而非强硬报错', () => {
      const copy = buildReminderCopy({
        dogName: '可乐',
        trigger: {
          step: makeStep({ status: 'OVERDUE' }),
          triggerType: 'OVERDUE_3D',
          anchorWindowStart: '2026-01-01',
          daysUntilWindow: -30,
          daysPastEnd: 20,
        },
        hasRecords: false,
      });
      expect(copy.title).toContain('疫苗记录还是空的');
      expect(copy.body).toContain('拍照');
    });
  });
});
