import * as XLSX from 'xlsx';
import { HealthService } from '../../../src/application/health/health.service';
import { FollowUpReminderService } from '../../../src/application/health/followup-reminder.service';
import {
  extractExcelTextFromBuffer,
  resolveHealthDocumentFileKind,
  sanitizeExtractedCheckupFindings,
} from '../../../src/application/health/health-report-extraction.service';
import { resolveShareAttachmentFileType } from '../../../src/application/health/health-share.service';
import { formatStructuredLabItemsToText } from '../../../src/domain/health/structured-lab';
import {
  deriveMedicationNames,
  mergeStructuredMedicationItems,
  normalizeStructuredMedicationItems,
} from '../../../src/domain/health/structured-medication';

describe('健康管理体验升级 V2 · 后端核心契约测试', () => {
  const DOG_ID = '11111111-1111-4111-8111-111111111111';
  const CUSTOMER_ID = '22222222-2222-4222-8222-222222222222';

  describe('1. 结构化用药与防多喂药频次底线', () => {
    it('仅接受每日 1/2/3 次，非法或隔日频次不落库且绝不编造天数', () => {
      const normalized = normalizeStructuredMedicationItems(
        [
          { name: '速诺', freq: 2, days: 5, times: ['08:00', '20:00'] },
          { name: '布拉迪酵母', freq: 4 as any, days: 0 as any },
          { name: '益生菌' },
        ],
        ['速诺', '奥美拉唑'],
        '2026-12-15',
      );

      expect(normalized).toEqual([
        {
          name: '速诺',
          freq: 2,
          days: 5,
          startDate: '2026-12-15',
          times: ['08:00', '20:00'],
        },
        { name: '布拉迪酵母' },
        { name: '益生菌' },
        { name: '奥美拉唑' },
      ]);
      expect(deriveMedicationNames(normalized)).toEqual([
        '速诺',
        '布拉迪酵母',
        '益生菌',
        '奥美拉唑',
      ]);
    });

    it('多页合并按规范药名去重并保留更完整的频次/天数，不出现 [object Object]', () => {
      const merged = mergeStructuredMedicationItems(
        [{ name: '速诺' }, { name: '莫沙必利', freq: 3, days: 7 }],
        [{ name: '速诺', freq: 2, days: 5 }, { name: '益生菌', freq: 1, days: 10 }],
        '2026-12-15',
      );
      expect(merged.map((m) => m.name)).toEqual(['速诺', '莫沙必利', '益生菌']);
      expect(merged[0]).toMatchObject({ name: '速诺', freq: 2, days: 5 });
    });
  });

  describe('2. 单行化验分组保真与纯文本格式化', () => {
    it('按首次出现的分组归并同组项目，不把 [参考 ...] 混进纯文本破坏排版', () => {
      const text = formatStructuredLabItemsToText([
        { group: '生化', name: 'ALT', value: '144', unit: 'U/L', refRange: '10-90', flag: '偏高' },
        { group: '血常规', name: 'WBC', value: '18.2', unit: '10^9/L', refRange: '5.5-16.9', flag: '偏高' },
        { group: '生化', name: 'ALB', value: '32', unit: 'g/L', refRange: '23-40', flag: '正常' },
      ]);
      expect(text).toBe(
        ['生化', 'ALT 144 U/L（偏高）', 'ALB 32 g/L', '血常规', 'WBC 18.2 10^9/L（偏高）'].join('\n'),
      );
      expect(text).not.toContain('[参考');
    });
  });

  describe('3. Excel / Word 全链路类型识别与解析', () => {
    it('准确识别带 query/hash 的 pdf / doc / docx / xls / xlsx', () => {
      expect(resolveHealthDocumentFileKind('https://cdn.example/a/report.XLSX?sign=1#p1')).toBe('xlsx');
      expect(resolveHealthDocumentFileKind('https://cdn.example/a/report.xls?sign=1')).toBe('xls');
      expect(resolveHealthDocumentFileKind('https://cdn.example/a/report.docx')).toBe('docx');
      expect(resolveHealthDocumentFileKind('https://cdn.example/a/report.doc')).toBe('doc');
      expect(resolveShareAttachmentFileType('https://cdn.example/a/lab.xlsx?token=abc')).toBe('xlsx');
      expect(resolveShareAttachmentFileType('https://cdn.example/a/lab.doc#top')).toBe('doc');
    });

    it('从真实 Excel Buffer 抽取化验表格文本', () => {
      const wb = XLSX.utils.book_new();
      const ws = XLSX.utils.aoa_to_sheet([
        ['项目', '结果', '单位', '提示'],
        ['丙氨酸氨基转移酶(ALT)', '144', 'U/L', '偏高'],
        ['白蛋白(ALB)', '35.2', 'g/L', '正常'],
      ]);
      XLSX.utils.book_append_sheet(wb, ws, '生化');
      const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
      const text = extractExcelTextFromBuffer(buf);
      expect(text).toContain('丙氨酸氨基转移酶(ALT)');
      expect(text).toContain('144');
      expect(text).toContain('偏高');
    });
  });

  describe('4. 原子「看病 ⇄ 体检」互转与空化验清空', () => {
    it('看病转体检在单事务中迁提醒、改消息深链、保留症状/用药到备注且只删移除的 diff 附件', async () => {
      const createdCheckup = {
        id: 'chk-new-1',
        dogId: DOG_ID,
        checkupType: 'ROUTINE',
        checkupDate: new Date('2026-12-10'),
        findings: '轻度胆泥沉积',
        labValues: null,
        labItems: [],
        recommendations: '低脂饮食，一个月复查',
        followUpDate: new Date('2027-01-10'),
        notes: '原症状：偶尔干呕\n原用药：速诺（每日2次，共5天）',
        hospitalName: '瑞鹏医院',
        veterinarian: null,
        attachments: ['https://cdn.example/medical-reports/keep.jpg'],
        createdAt: new Date(),
        updatedAt: new Date(),
      };

      const tx: any = {
        checkupRecord: { create: jest.fn().mockResolvedValue(createdCheckup) },
        followUpReminderLog: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
        customerMessage: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
        medicalRecord: { delete: jest.fn().mockResolvedValue({}) },
      };

      const prisma: any = {
        $transaction: jest.fn().mockImplementation(async (fn: any) => fn(tx)),
        medicalRecord: { count: jest.fn().mockResolvedValue(0) },
        checkupRecord: { count: jest.fn().mockResolvedValue(0) },
        allergyRecord: { count: jest.fn().mockResolvedValue(0) },
        vaccineRecord: { count: jest.fn().mockResolvedValue(0) },
        antibodyTestRecord: { count: jest.fn().mockResolvedValue(0) },
        dogHealthShareToken: { findMany: jest.fn().mockResolvedValue([]) },
      };

      const medicalRepo: any = {
        findById: jest.fn().mockResolvedValue({
          id: 'med-old-1',
          dogId: DOG_ID,
          visitDate: new Date('2026-12-10'),
          chiefComplaint: '偶尔干呕',
          diagnosis: '轻度胆泥沉积',
          treatment: '低脂饮食，一个月复查',
          exams: '腹部B超',
          vitals: null,
          medications: ['速诺'],
          medicationItems: [{ name: '速诺', freq: 2, days: 5 }],
          labValues: 'ALT 144 U/L',
          labItems: [{ name: 'ALT', value: '144', unit: 'U/L' }],
          followUpDate: new Date('2027-01-10'),
          hospitalName: '瑞鹏医院',
          veterinarian: null,
          notes: '',
          attachments: [
            'https://cdn.example/medical-reports/keep.jpg',
            'https://cdn.example/medical-reports/removed.jpg',
          ],
        }),
        update: jest.fn(),
      };
      const checkupRepo: any = { findById: jest.fn(), update: jest.fn() };
      const dogRepo: any = {
        findById: jest.fn().mockResolvedValue({ id: DOG_ID, ownerId: CUSTOMER_ID }),
      };
      const cosService: any = { deleteImage: jest.fn().mockResolvedValue(undefined) };

      const service = new HealthService(
        {} as any,
        checkupRepo,
        medicalRepo,
        {} as any,
        dogRepo,
        cosService,
        prisma,
      );

      const res = await service.convertHealthRecord(DOG_ID, CUSTOMER_ID, {
        sourceType: 'medical',
        sourceId: 'med-old-1',
        targetType: 'checkup',
        checkupDate: '2026-12-10',
        findings: '轻度胆泥沉积',
        recommendations: '低脂饮食，一个月复查',
        followUpDate: '2027-01-10',
        labValues: '',
        labItems: [],
        attachments: ['https://cdn.example/medical-reports/keep.jpg'],
      });

      expect(res.targetType).toBe('checkup');
      expect(res.record.id).toBe('chk-new-1');
      expect(res.preservedNotice).toContain('原症状');
      expect(res.preservedNotice).toContain('原用药');
      // 确认清空化验生效
      expect(tx.checkupRecord.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            labValues: null,
            labItems: [],
          }),
        }),
      );
      // 确认提醒日志与消息深链已迁移
      expect(tx.followUpReminderLog.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            recordKind: 'CHECKUP',
            recordId: 'chk-new-1',
            medicalRecordId: null,
            checkupRecordId: 'chk-new-1',
          }),
        }),
      );
      expect(tx.customerMessage.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            customerId: CUSTOMER_ID,
            linkType: 'MEDICAL_FOLLOWUP',
            linkId: `${DOG_ID}:med-old-1`,
          },
          data: { linkId: `${DOG_ID}:chk-new-1` },
        }),
      );
      // 确认仅删除用户移除的附件，未误删保留的附件
      expect(cosService.deleteImage).toHaveBeenCalledTimes(1);
      expect(cosService.deleteImage).toHaveBeenCalledWith('medical-reports/removed.jpg');
    });
  });

  describe('5. 体检复查提醒汇总（逾期 >7 天自动退出）与定时推送防重', () => {
    it('体检复查纳入提醒汇总并过滤逾期超过 7 天的过期记录，且定时推送按复查文案去重', async () => {
      const now = new Date('2026-12-15T01:00:00.000Z'); // 北京时间 2026-12-15 09:00
      const logs = new Map<string, any>();

      const prisma: any = {
        globalConfig: { findUnique: jest.fn().mockResolvedValue(null) },
        supplementShopConfig: { findUnique: jest.fn().mockResolvedValue(null) },
        dog: {
          findMany: jest.fn().mockResolvedValue([
            {
              id: DOG_ID,
              name: '面包',
              medicalRecords: [],
              checkupRecords: [
                {
                  id: 'chk-upcoming',
                  findings: '轻度胆泥',
                  hospitalName: '瑞鹏医院',
                  followUpDate: new Date('2026-12-16'), // 明天
                },
                {
                  id: 'chk-expired',
                  findings: '去年体检',
                  hospitalName: '老医院',
                  followUpDate: new Date('2026-12-01'), // 逾期 14 天，应过滤
                },
              ],
            },
          ]),
        },
        medicalRecord: { findMany: jest.fn().mockResolvedValue([]) },
        checkupRecord: {
          findMany: jest.fn().mockResolvedValue([
            {
              id: 'chk-upcoming',
              dogId: DOG_ID,
              findings: '轻度胆泥',
              hospitalName: '瑞鹏医院',
              followUpDate: new Date('2026-12-16'),
              dog: {
                id: DOG_ID,
                name: '面包',
                ownerId: CUSTOMER_ID,
                owner: { id: CUSTOMER_ID, wechatOpenid: null },
              },
            },
          ]),
        },
        followUpReminderSubscription: {
          findMany: jest.fn().mockResolvedValue([]),
          findUnique: jest.fn().mockResolvedValue(null),
        },
        followUpReminderLog: {
          findUnique: jest.fn().mockImplementation(async ({ where }: any) => {
            const k = where.recordKind_recordId_followUpDate_triggerType;
            return logs.get(`${k.recordKind}:${k.recordId}:${k.followUpDate}:${k.triggerType}`) || null;
          }),
          create: jest.fn().mockImplementation(async ({ data }: any) => {
            const row = { id: 'log-chk-1', ...data };
            logs.set(`${data.recordKind}:${data.recordId}:${data.followUpDate}:${data.triggerType}`, row);
            return row;
          }),
          update: jest.fn().mockImplementation(async ({ where, data }: any) => {
            for (const row of logs.values()) {
              if (row.id === where.id) Object.assign(row, data);
            }
            return {};
          }),
        },
      };
      const customerMessageService: any = { send: jest.fn().mockResolvedValue(true) };

      const service = new FollowUpReminderService(prisma, customerMessageService);

      const summary = await service.getCustomerSummary(CUSTOMER_ID, now);
      expect(summary.items).toHaveLength(1);
      expect(summary.items[0]).toMatchObject({
        recordKind: 'CHECKUP',
        recordId: 'chk-upcoming',
        title: '轻度胆泥',
        daysUntil: 1,
      });

      const first = await service.runDailyReminders({ now });
      expect(first.triggered).toBe(1);
      expect(first.sentInApp).toBe(1);
      expect(customerMessageService.send).toHaveBeenCalledWith(
        expect.objectContaining({
          title: '明天记得带面包去复查',
          linkType: 'MEDICAL_FOLLOWUP',
          linkId: `${DOG_ID}:chk-upcoming`,
        }),
      );

      const second = await service.runDailyReminders({ now });
      expect(second.deduped).toBe(1);
      expect(second.sentInApp).toBe(0);
    });
  });

  describe('7. 体检结论清洗：剔除仪器单项参考注释', () => {
    it('自动剔除 cCRP:无提示意义或基本正常; 等机器注释，保留真实医生结论', () => {
      expect(sanitizeExtractedCheckupFindings('cCRP:无提示意义或基本正常;')).toBe('');
      expect(sanitizeExtractedCheckupFindings('本结果仅对本次样本负责；肝脏轻度回声增强')).toBe(
        '肝脏轻度回声增强',
      );
      expect(sanitizeExtractedCheckupFindings('血常规与生化未见明显异常')).toBe(
        '血常规与生化未见明显异常',
      );
    });
  });
});
