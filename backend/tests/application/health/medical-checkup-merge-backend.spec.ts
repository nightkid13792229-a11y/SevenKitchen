import { HealthService } from '../../../src/application/health/health.service';
import { HealthShareService } from '../../../src/application/health/health-share.service';
import { HealthTimelineService } from '../../../src/application/health/health-timeline.service';
import { FollowUpReminderService } from '../../../src/application/health/followup-reminder.service';
import { toBeijingDateText } from '../../../src/application/health/vaccine-reminder.service';

describe('看病/体检合并升级 · 后端闭环验证', () => {
  const DOG_ID = 'dog-1';
  const CUSTOMER_ID = 'cust-1';

  describe('1. 分享给医生 · 附件严格隔离 & PDF 识别', () => {
    it('仅勾选最近体检时绝不带入看病或疫苗附件', async () => {
      const prisma: any = {
        dog: { findUnique: jest.fn().mockResolvedValue({ id: DOG_ID, ownerId: CUSTOMER_ID }) },
        medicalRecord: {
          findMany: jest.fn().mockResolvedValue([
            {
              id: 'm1',
              visitDate: new Date('2026-12-01'),
              diagnosis: '胃炎',
              chiefComplaint: '呕吐',
              attachments: ['https://cdn/visit-secret.jpg'],
            },
          ]),
        },
        checkupRecord: {
          findMany: jest.fn().mockResolvedValue([
            {
              id: 'c1',
              checkupDate: new Date('2026-12-05'),
              findings: 'ALT 偏高',
              attachments: ['https://cdn/checkup-report.pdf'],
            },
          ]),
        },
        vaccineRecord: {
          findMany: jest.fn().mockResolvedValue([
            { id: 'v1', vaccinationDate: new Date('2026-11-01'), vaccineName: '狂犬', attachments: ['https://cdn/vaccine.jpg'] },
          ]),
        },
        dogHealthShareToken: {
          create: jest.fn().mockImplementation(({ data }: any) => Promise.resolve(data)),
        },
      };
      const timeline = {
        getVisitSummary: jest.fn().mockResolvedValue({
          dog: { name: '面包', breedName: '柯基', gender: '公', ageText: '2岁' },
          recentCheckups: [{ id: 'c1', date: '2026-12-05', findings: 'ALT 偏高' }],
        }),
      } as any;

      const service = new HealthShareService(prisma, timeline);
      await service.createShare(CUSTOMER_ID, DOG_ID, {
        contentMode: 'BOTH',
        sections: ['checkups'],
      });

      const savedSnapshot = prisma.dogHealthShareToken.create.mock.calls[0][0].data.snapshot;
      expect(savedSnapshot.attachments).toHaveLength(1);
      expect(savedSnapshot.attachments[0].sourceUrl).toBe('https://cdn/checkup-report.pdf');
      expect(savedSnapshot.attachments[0].fileType).toBe('pdf');
      expect(savedSnapshot.attachments[0].name).toMatch(/\.pdf$/);
      expect(JSON.stringify(savedSnapshot)).not.toContain('visit-secret.jpg');
      expect(JSON.stringify(savedSnapshot)).not.toContain('vaccine.jpg');
    });
  });

  describe('2. 时间线 & 占位假病历隔离', () => {
    it('隐藏定制食谱下单占位病历，并丰富体检异常与医生建议摘要', async () => {
      const prisma: any = {
        dog: {
          findUnique: jest.fn().mockResolvedValue({
            id: DOG_ID,
            ownerId: CUSTOMER_ID,
            name: '面包',
            gender: 'MALE',
            birthday: new Date('2023-01-01'),
            currentWeightKg: 10,
            bcsScore: 5,
          }),
        },
        dogBreed: { findUnique: jest.fn().mockResolvedValue({ name: '柯基' }) },
        medicalRecord: {
          findMany: jest.fn().mockResolvedValue([
            {
              id: 'm-placeholder',
              visitDate: new Date('2026-12-01'),
              chiefComplaint: '定制食谱时提供',
              diagnosis: '历史胰腺炎',
              status: 'PENDING_CONFIRMATION',
              attachments: [],
            },
            {
              id: 'm-real',
              visitDate: new Date('2026-12-08'),
              chiefComplaint: '拉稀',
              diagnosis: '急性肠炎',
              status: 'TREATING',
              medications: ['蒙脱石散'],
              attachments: [],
            },
          ]),
        },
        checkupRecord: {
          findMany: jest.fn().mockResolvedValue([
            {
              id: 'c1',
              checkupDate: new Date('2026-12-09'),
              checkupType: 'ROUTINE',
              findings: '整体良好，个别酶偏高',
              labValues: '生化\nALT 160 U/L（偏高）',
              recommendations: '两周后复查肝功，低脂清淡',
              attachments: [],
            },
          ]),
        },
        allergyRecord: { findMany: jest.fn().mockResolvedValue([]) },
        vaccineRecord: { findMany: jest.fn().mockResolvedValue([]) },
        antibodyTestRecord: { findMany: jest.fn().mockResolvedValue([]) },
        weightRecord: { findMany: jest.fn().mockResolvedValue([]) },
      };

      const timeline = new HealthTimelineService(prisma);
      const tl = await timeline.getTimeline(CUSTOMER_ID, DOG_ID);
      expect(tl.events.map((e) => e.id)).toEqual(['c1', 'm-real']);
      expect(tl.counts.visit).toBe(1);
      const checkupEvt = tl.events.find((e) => e.id === 'c1');
      expect(checkupEvt?.detail).toContain('ALT 160');
      expect(checkupEvt?.detail).toContain('低脂清淡');

      const summary = await timeline.getVisitSummary(CUSTOMER_ID, DOG_ID);
      expect(summary.recentVisits.map((v) => v.id)).toEqual(['m-real']);
    });
  });

  describe('3. COS 删除真实生效 + 日期防呆校验', () => {
    it('先删数据库再查引用并删 COS，且编辑去掉旧附件一并清理 COS', async () => {
      const checkupRepo: any = {
        findById: jest.fn().mockResolvedValue({
          id: 'c1',
          dogId: DOG_ID,
          checkupDate: new Date('2026-12-01'),
          attachments: ['https://img/checkup-reports/old.jpg', 'https://img/checkup-reports/keep.jpg'],
        }),
        update: jest.fn().mockImplementation(async (_id: string, patch: any) => ({
          id: 'c1',
          dogId: DOG_ID,
          checkupDate: new Date('2026-12-01'),
          checkupType: 'ROUTINE',
          attachments: patch.attachments,
          createdAt: new Date(),
          updatedAt: new Date(),
        })),
        delete: jest.fn().mockResolvedValue(undefined),
      };
      const cosService: any = { deleteImage: jest.fn().mockResolvedValue(undefined) };
      const callOrder: string[] = [];
      checkupRepo.delete.mockImplementation(async () => {
        callOrder.push('db-delete');
      });
      cosService.deleteImage.mockImplementation(async (key: string) => {
        callOrder.push(`cos-delete:${key}`);
      });

      const prisma: any = {
        medicalRecord: { count: jest.fn().mockResolvedValue(0) },
        checkupRecord: { count: jest.fn().mockResolvedValue(0) },
        allergyRecord: { count: jest.fn().mockResolvedValue(0) },
        vaccineRecord: { count: jest.fn().mockResolvedValue(0) },
        antibodyTestRecord: { count: jest.fn().mockResolvedValue(0) },
        dogHealthShareToken: { count: jest.fn().mockResolvedValue(0) },
      };

      const healthService = new HealthService(
        {} as any,
        checkupRepo,
        {} as any,
        {} as any,
        { findById: jest.fn().mockResolvedValue({ id: DOG_ID, ownerId: CUSTOMER_ID }) } as any,
        cosService,
        prisma,
      );

      // 编辑去掉 old.jpg 应清理 old.jpg，保留 keep.jpg
      await healthService.updateCheckupRecord('c1', CUSTOMER_ID, {
        attachments: ['https://img/checkup-reports/keep.jpg'],
      });
      expect(cosService.deleteImage).toHaveBeenCalledWith('checkup-reports/old.jpg');
      expect(cosService.deleteImage).not.toHaveBeenCalledWith('checkup-reports/keep.jpg');

      // 删除记录先删 DB 再删 COS
      await healthService.deleteCheckupRecord('c1', CUSTOMER_ID);
      expect(callOrder.indexOf('db-delete')).toBeLessThan(
        callOrder.indexOf('cos-delete:checkup-reports/keep.jpg'),
      );

      // 传 COS key 调清理接口时，仍需按归一化 key 保护未撤销分享快照中的完整 URL 原件
      prisma.dogHealthShareToken = {
        findMany: jest.fn().mockResolvedValue([
          {
            snapshot: {
              attachments: [
                {
                  sourceUrl:
                    'https://cdn.example.com/checkup-reports/temp/in-share.pdf?sign=123',
                },
              ],
            },
          },
        ]),
      };
      cosService.deleteImage.mockClear();
      const res = await healthService.cleanupUnreferencedHealthAttachments(
        [
          'checkup-reports/temp/in-share.pdf',
          'checkup-reports/temp/abandoned.jpg',
          'checkup-reports/temp/../escape.jpg',
        ],
        ['checkup-reports/temp/'],
      );
      expect(res.deletedCount).toBe(1);
      expect(cosService.deleteImage).toHaveBeenCalledTimes(1);
      expect(cosService.deleteImage).toHaveBeenCalledWith(
        'checkup-reports/temp/abandoned.jpg',
      );
    });

    it('拦截未来就诊日、未来体检日及早于就诊日的复诊日期', async () => {
      const checkupRepo: any = { create: jest.fn() };
      const medicalRepo: any = { create: jest.fn() };
      const healthService = new HealthService(
        {} as any,
        checkupRepo,
        medicalRepo,
        {} as any,
        { findById: jest.fn().mockResolvedValue({ id: DOG_ID, ownerId: CUSTOMER_ID }) } as any,
        { deleteImage: jest.fn() } as any,
        {} as any,
      );

      await expect(
        healthService.createCheckupRecord(CUSTOMER_ID, {
          dogId: DOG_ID,
          checkupDate: '2099-01-01',
          findings: '未来',
        }),
      ).rejects.toThrow('体检日期不能晚于今天');

      await expect(
        healthService.createMedicalRecord(CUSTOMER_ID, {
          dogId: DOG_ID,
          visitDate: '2099-01-01',
          diagnosis: '未来',
        }),
      ).rejects.toThrow('就诊日期不能晚于今天');

      await expect(
        healthService.createMedicalRecord(CUSTOMER_ID, {
          dogId: DOG_ID,
          visitDate: '2026-12-08',
          followUpDate: '2026-12-05',
          diagnosis: '胃炎',
        }),
      ).rejects.toThrow('复诊日期不能早于就诊日期');
    });
  });

  describe('4. 复诊前 1 天微信订阅 + 站内消息提醒与防重', () => {
    it('提前 1 天发出站内信与微信订阅消息并扣减配额且不重复推送', async () => {
      const now = new Date('2026-12-10T01:35:00.000Z'); // 北京 2026-12-10 09:35
      const tomorrow = toBeijingDateText(new Date(now.getTime() + 86400000));
      const logs = new Map<string, any>();

      const prisma: any = {
        globalConfig: {
          findUnique: jest.fn().mockResolvedValue({
            wechatTemplateFollowUpReminder: 'tpl-followup-1',
          }),
        },
        supplementShopConfig: { findUnique: jest.fn().mockResolvedValue(null) },
        medicalRecord: {
          findMany: jest.fn().mockResolvedValue([
            {
              id: 'm-f1',
              dogId: DOG_ID,
              diagnosis: '肠胃炎',
              hospitalName: '瑞鹏医院',
              status: 'TREATING',
              followUpDate: new Date(`${tomorrow}T00:00:00.000Z`),
              dog: {
                id: DOG_ID,
                name: '面包',
                ownerId: CUSTOMER_ID,
                owner: { id: CUSTOMER_ID, wechatOpenid: 'openid-1' },
              },
            },
          ]),
        },
        followUpReminderLog: {
          findUnique: jest.fn().mockImplementation(async ({ where }: any) => {
            const k = `${where.medicalRecordId_followUpDate_triggerType.medicalRecordId}:${where.medicalRecordId_followUpDate_triggerType.followUpDate}:${where.medicalRecordId_followUpDate_triggerType.triggerType}`;
            return logs.get(k) || null;
          }),
          create: jest.fn().mockImplementation(async ({ data }: any) => {
            const k = `${data.medicalRecordId}:${data.followUpDate}:${data.triggerType}`;
            const row = { id: 'log-1', ...data };
            logs.set(k, row);
            return row;
          }),
          update: jest.fn().mockImplementation(async ({ where, data }: any) => {
            for (const row of logs.values()) {
              if (row.id === where.id) Object.assign(row, data);
            }
            return {};
          }),
        },
        followUpReminderSubscription: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'sub-1',
            remainingQuota: 2,
            templateId: 'tpl-followup-1',
          }),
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

      const first = await service.runDailyReminders({ now });
      expect(first.triggered).toBe(1);
      expect(first.sentInApp).toBe(1);
      expect(first.sentWechat).toBe(1);
      expect(customerMessageService.send).toHaveBeenCalledWith(
        expect.objectContaining({
          category: 'HEALTH',
          linkType: 'MEDICAL_FOLLOWUP',
          linkId: `${DOG_ID}:m-f1`,
        }),
      );
      expect(prisma.followUpReminderSubscription.update).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ remainingQuota: 1 }) }),
      );

      const second = await service.runDailyReminders({ now });
      expect(second.deduped).toBe(1);
      expect(second.sentInApp).toBe(0);
    });
  });
});
