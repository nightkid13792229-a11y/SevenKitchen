import {
  deriveAttachmentUrls,
  normalizeStructuredAttachmentItems,
} from '../../../src/domain/health/structured-attachment';
import {
  deriveMedicationNames,
  formatMedicationSummary,
  normalizeStructuredMedicationItems,
} from '../../../src/domain/health/structured-medication';
import {
  buildSystemPrompt,
  normalizeDrafts,
  resolveAutoDocumentType,
  resolveHealthDocumentFileKind,
} from '../../../src/application/health/health-report-extraction.service';
import { HealthService } from '../../../src/application/health/health.service';
import {
  HealthShareService,
  resolveShareAttachmentFileType,
} from '../../../src/application/health/health-share.service';
import {
  HealthTimelineService,
  formatCheckupType,
} from '../../../src/application/health/health-timeline.service';
import { SharedHealthController } from '../../../src/interfaces/controllers/shared-health.controller';
import { TencentCosService } from '../../../src/infrastructure/services/tencent-cos.service';

describe('看病/检查板块临床与家长体验全面升级 · 后端 TDD 验证', () => {
  const DOG_ID = '11111111-1111-4111-8111-111111111111';
  const CUSTOMER_ID = '22222222-2222-4222-8222-222222222222';

  describe('1. 原件分类标签与症状短视频类型识别（双向兼容 attachments）', () => {
    it('支持病历处方、化验报告、X光/B超影像、专项报告与15秒症状短视频自动归类并派生URL数组', () => {
      const items = normalizeStructuredAttachmentItems(
        [
          {
            url: 'https://cdn.example.com/medical-reports/temp/xray-1.jpg',
            category: 'IMAGING',
            label: '胸部X光侧位',
          },
          {
            url: 'https://cdn.example.com/medical-reports/temp/cough.mp4',
            category: 'SYMPTOM_VIDEO',
            label: '夜间鹅鸣音咳嗽',
            durationSec: 12,
          },
        ],
        [
          'https://cdn.example.com/medical-reports/temp/xray-1.jpg',
          'https://cdn.example.com/medical-reports/temp/lab.pdf',
        ],
      );

      expect(items).toHaveLength(3);
      expect(items[0]).toMatchObject({
        url: 'https://cdn.example.com/medical-reports/temp/xray-1.jpg',
        category: 'IMAGING',
        label: '胸部X光侧位',
        fileType: 'image',
      });
      expect(items[1]).toMatchObject({
        url: 'https://cdn.example.com/medical-reports/temp/cough.mp4',
        category: 'SYMPTOM_VIDEO',
        label: '夜间鹅鸣音咳嗽',
        fileType: 'video',
        durationSec: 12,
      });
      expect(items[2]).toMatchObject({
        url: 'https://cdn.example.com/medical-reports/temp/lab.pdf',
        fileType: 'pdf',
      });
      expect(deriveAttachmentUrls(items)).toEqual([
        'https://cdn.example.com/medical-reports/temp/xray-1.jpg',
        'https://cdn.example.com/medical-reports/temp/cough.mp4',
        'https://cdn.example.com/medical-reports/temp/lab.pdf',
      ]);
    });

    it('COS 扩展名与分享附件类型完整支持 mp4 / mov / m4v / webm 视频', () => {
      const cos = new TencentCosService({
        get: (k: string) => (k === 'COS_REGION' ? 'ap-guangzhou' : 'dummy'),
      } as any);
      expect((cos as any).getFileExtension('cough-video.MP4?sign=1')).toBe('mp4');
      expect((cos as any).getFileExtension('gait.mov')).toBe('mov');
      expect(resolveShareAttachmentFileType('https://cdn.example/v/cough.mp4?x=1')).toBe('video');
      expect(resolveShareAttachmentFileType('https://cdn.example/v/gait.MOV')).toBe('video');
      expect(resolveHealthDocumentFileKind('https://cdn.example/v/cough.mp4')).toBe('video');
    });
  });

  describe('2. 7 类检查场景标签与基因检查报告 AI 抽取', () => {
    it('支持常规体检、术前检查、专项复查、X光/B超、过敏检查、基因检查、传染病筛查的可读中文映射', () => {
      expect(formatCheckupType('ROUTINE')).toBe('常规体检');
      expect(formatCheckupType('PRE_ANESTHESIA')).toBe('麻醉前检查');
      expect(formatCheckupType('PRE_OP')).toBe('术前检查');
      expect(formatCheckupType('FOLLOW_UP')).toBe('复查');
      expect(formatCheckupType('IMAGING')).toBe('X光/B超影像');
      expect(formatCheckupType('ALLERGY')).toBe('过敏检查');
      expect(formatCheckupType('GENETIC')).toBe('基因检查');
      expect(formatCheckupType('INFECTIOUS')).toBe('传染病筛查');
    });

    it('AUTO 模式支持识别 GENETIC_REPORT（如 MDR1 药物敏感基因），原样照抄突变状态不臆造诊断', () => {
      expect(resolveAutoDocumentType('GENETIC_REPORT')).toBe('GENETIC_REPORT');
      const prompt = buildSystemPrompt('AUTO', 'image');
      expect(prompt).toContain('GENETIC_REPORT');

      const drafts = normalizeDrafts('GENETIC_REPORT' as any, {
        drafts: [
          {
            checkupDate: '2026-11-20',
            hospitalName: '中农基因检测中心',
            patientName: '面包',
            findings: 'MDR1 多药耐药基因纯合突变（-/-）',
            recommendations: '禁用或慎用伊维菌素、多拉菌素及部分麻醉镇静药',
            geneticItems: [
              {
                gene: 'MDR1',
                label: '多药耐药基因(MDR1)',
                outcome: 'HIGH_RISK',
                rawResult: '纯合突变 (-/-)',
                safetyAlert: '禁用或慎用伊维菌素等大环内酯类药物',
              },
              {
                gene: 'DM',
                label: '退行性脊髓病(DM)',
                outcome: 'CLEAR',
                rawResult: '正常 (+/+)',
              },
            ],
          },
        ],
      });

      expect(drafts).toHaveLength(1);
      expect(drafts[0]).toMatchObject({
        checkupDate: '2026-11-20',
        checkupType: 'GENETIC',
        hospitalName: '中农基因检测中心',
        findings: 'MDR1 多药耐药基因纯合突变（-/-）',
      });
      expect(drafts[0].specialMeta).toMatchObject({
        kind: 'GENETIC',
        items: [
          expect.objectContaining({
            gene: 'MDR1',
            outcome: 'HIGH_RISK',
          }),
          expect.objectContaining({
            gene: 'DM',
            outcome: 'CLEAR',
          }),
        ],
      });
    });
  });

  describe('3. 真实临床用药（院内注射 / 长期维持 / 隔天 / 按需 + 单次剂量）', () => {
    it('兼容原有每日1/2/3次防误响底线，同时支持院内打针、长期用药、隔日/按需及单次剂量', () => {
      const normalized = normalizeStructuredMedicationItems(
        [
          { name: '赛瑞宁（马罗匹坦）', mode: 'IN_CLINIC', dose: '0.8ml 皮下注射' },
          { name: '匹莫苯丹', mode: 'LONG_TERM', freq: 2, dose: '1.25mg/次' },
          { name: '泼尼松龙', mode: 'EVERY_OTHER_DAY', days: 14, dose: '半片' },
          { name: '蒙脱石散', mode: 'AS_NEEDED', dose: '半包' },
        ],
        undefined,
        '2026-12-20',
      );

      expect(normalized).toHaveLength(4);
      expect(normalized[0]).toMatchObject({
        name: '赛瑞宁（马罗匹坦）',
        mode: 'IN_CLINIC',
        dose: '0.8ml 皮下注射',
      });
      expect(normalized[1]).toMatchObject({
        name: '匹莫苯丹',
        mode: 'LONG_TERM',
        freq: 2,
        dose: '1.25mg/次',
      });
      expect(deriveMedicationNames(normalized)).toEqual([
        '赛瑞宁（马罗匹坦）',
        '匹莫苯丹',
        '泼尼松龙',
        '蒙脱石散',
      ]);
      const summary = formatMedicationSummary(normalized);
      expect(summary).toContain('医院已打针/处置');
      expect(summary).toContain('长期维持');
      expect(summary).toContain('1.25mg/次');
    });
  });

  describe('4. 零专业门槛录入（诊断可空）+ 初诊→复诊痊愈自动联动完结', () => {
    it('允许家长仅填写大白话症状不填医生诊断，且标记复诊为已痊愈时自动把关联初诊完结为已痊愈', async () => {
      const records = new Map<string, any>([
        [
          'med-initial',
          {
            id: 'med-initial',
            dogId: DOG_ID,
            visitDate: new Date('2026-12-10'),
            chiefComplaint: '呕吐、拉稀',
            diagnosis: '急性肠胃炎',
            status: 'TREATING',
            parentRecordId: null,
            attachments: [],
            createdAt: new Date(),
            updatedAt: new Date(),
          },
        ],
      ]);

      const medicalRepo: any = {
        findById: jest.fn().mockImplementation(async (id: string) => records.get(id) || null),
        create: jest.fn().mockImplementation(async (data: any) => {
          const row = {
            id: 'med-followup',
            ...data,
            createdAt: new Date(),
            updatedAt: new Date(),
          };
          records.set(row.id, row);
          return row;
        }),
        update: jest.fn().mockImplementation(async (id: string, patch: any) => {
          const prev = records.get(id);
          const next = { ...prev, ...patch, updatedAt: new Date() };
          records.set(id, next);
          return next;
        }),
      };

      const service = new HealthService(
        {} as any,
        {} as any,
        medicalRepo,
        {} as any,
        { findById: jest.fn().mockResolvedValue({ id: DOG_ID, ownerId: CUSTOMER_ID }) } as any,
        { deleteImage: jest.fn() } as any,
        {} as any,
      );

      // 创建一条只有大白话症状、没有医生诊断、且直接标为已痊愈的复诊记录
      const created = await service.createMedicalRecord(CUSTOMER_ID, {
        dogId: DOG_ID,
        visitDate: '2026-12-18',
        chiefComplaint: '复查便便已成型，精神食欲恢复',
        diagnosis: '',
        status: 'RECOVERED' as any,
        parentRecordId: 'med-initial',
        entrySource: 'OWNER',
      } as any);

      expect(created.diagnosis).toBe('');
      expect(created.entrySource).toBe('OWNER');
      expect(created.parentRecordId).toBe('med-initial');
      // 关键：初诊记录 med-initial 自动从 TREATING 联动归档为 RECOVERED！
      expect(records.get('med-initial').status).toBe('RECOVERED');
    });
  });

  describe('5. 双模式分享（临床转诊单 vs 朋友照护卡）：不截断5条、图文同卡、绝育与安全红线置顶、单条分享与草稿更新', () => {
    it('转诊单完整保留超过5条的历史病程且不重复打印进行中病历，原件索引直挂对应记录并置顶绝育/MDR1基因/长期在吃药', async () => {
      // 构造 7 条历史看病记录（1 条慢性心脏病长期吃匹莫苯丹 + 6 条已康复历史含早年十字韧带手术）
      const medicalList = [
        {
          id: 'm-heart',
          visitDate: new Date('2026-12-01'),
          chiefComplaint: '运动后喘促',
          diagnosis: '二尖瓣退行性病变 B2期',
          status: 'CHRONIC',
          medications: ['匹莫苯丹'],
          medicationItems: [
            { name: '匹莫苯丹', mode: 'LONG_TERM', freq: 2, dose: '1.25mg/次' },
          ],
          labValues: '心脏标志物\nNT-proBNP 1850 pmol/L（偏高）',
          labItems: [
            {
              group: '心脏标志物',
              name: 'NT-proBNP',
              value: '1850',
              unit: 'pmol/L',
              refRange: '0-900',
              flag: '偏高',
              abnormal: true,
            },
          ],
          attachments: ['https://cdn.example.com/medical-reports/chest-xray.jpg'],
          attachmentItems: [
            {
              url: 'https://cdn.example.com/medical-reports/chest-xray.jpg',
              category: 'IMAGING',
              label: '胸部X光正侧位',
            },
          ],
          entrySource: 'REPORT_AI',
        },
        ...Array.from({ length: 6 }, (_, idx) => ({
          id: `m-hist-${idx + 1}`,
          visitDate: new Date(`202${5 - Math.floor(idx / 3)}-0${(idx % 6) + 1}-10`),
          chiefComplaint: idx === 5 ? '右后肢跛行' : `历史小门诊 ${idx + 1}`,
          diagnosis: idx === 5 ? '前十字韧带TPLO手术' : `历史肠胃不适 ${idx + 1}`,
          status: 'RECOVERED',
          medications: [],
          attachments: [],
          entrySource: 'OWNER',
        })),
      ];

      const checkupList = [
        {
          id: 'c-genetic',
          checkupDate: new Date('2025-03-15'),
          checkupType: 'GENETIC',
          findings: 'MDR1 基因纯合突变高危',
          recommendations: '禁用伊维菌素等药物',
          specialMeta: {
            kind: 'GENETIC',
            items: [
              {
                gene: 'MDR1',
                label: '多药耐药基因(MDR1)',
                outcome: 'HIGH_RISK',
                safetyAlert: '禁用伊维菌素等大环内酯类药物',
              },
            ],
          },
          attachments: ['https://cdn.example.com/checkup-reports/mdr1.pdf'],
          attachmentItems: [
            {
              url: 'https://cdn.example.com/checkup-reports/mdr1.pdf',
              category: 'SPECIAL_REPORT',
              label: 'MDR1基因报告',
            },
          ],
          entrySource: 'REPORT_AI',
        },
      ];

      const prisma: any = {
        dog: {
          findUnique: jest.fn().mockResolvedValue({
            id: DOG_ID,
            ownerId: CUSTOMER_ID,
            name: '喜乐',
            breedId: 'b-1',
            birthday: new Date('2020-05-01'),
            gender: 'FEMALE',
            isNeutered: false,
            currentWeightKg: 9.6,
            bcsScore: 5,
            preferredFoods: '鸭肉',
            pickyFoods: '芹菜',
            medicalHistory: '',
          }),
        },
        dogBreed: { findUnique: jest.fn().mockResolvedValue({ id: 'b-1', name: '喜乐蒂' }) },
        medicalRecord: { findMany: jest.fn().mockResolvedValue(medicalList) },
        checkupRecord: { findMany: jest.fn().mockResolvedValue(checkupList) },
        allergyRecord: {
          findMany: jest.fn().mockResolvedValue([
            { id: 'a1', allergen: '牛肉', certainty: 'CONFIRMED', notes: '', createdAt: new Date() },
          ]),
        },
        allergyReport: { findMany: jest.fn().mockResolvedValue([]) },
        vaccineRecord: { findMany: jest.fn().mockResolvedValue([]) },
        antibodyTestRecord: { findMany: jest.fn().mockResolvedValue([]) },
        weightRecord: {
          findMany: jest.fn().mockResolvedValue([
            { id: 'w1', recordDate: new Date('2026-12-01'), weightKg: 9.6 },
            { id: 'w2', recordDate: new Date('2026-10-01'), weightKg: 9.2 },
          ]),
        },
        dogHealthShareToken: {
          create: jest.fn().mockImplementation(async ({ data }: any) => ({
            id: 'sh-1',
            ...data,
            createdAt: new Date(),
            revokedAt: null,
          })),
          findUnique: jest.fn(),
          findFirst: jest.fn(),
          update: jest.fn(),
        },
      };

      const timelineService = new HealthTimelineService(prisma);
      const shareService = new HealthShareService(prisma, timelineService);

      const created = await shareService.createShare(CUSTOMER_ID, DOG_ID, {
        contentMode: 'BOTH',
        audienceMode: 'VET',
      });
      const savedRow = prisma.dogHealthShareToken.create.mock.calls[0][0];
      prisma.dogHealthShareToken.findUnique.mockResolvedValue({
        id: 'sh-1',
        ...savedRow.data,
        revokedAt: null,
      });

      const pub = await shareService.getPublicShare(created.token);

      // ① 绝育状态清晰呈现（未绝育母犬是重要临床特征）
      expect(pub.dogLine).toContain('未绝育');
      expect(pub.audienceMode).toBe('VET');

      // ② 超过 5 条的历史病程全部保留（7 条看病 + 1 条基因检查 = 8 条），早年 TPLO 手术不丢失！
      expect(pub.clinicalFeed).toHaveLength(8);
      expect(JSON.stringify(pub.clinicalFeed)).toContain('前十字韧带TPLO手术');

      // ③ 原件直接挂在对应记录卡上（带代理相对地址与分类标签，且不泄露 COS 直链）
      const heartEntry = pub.clinicalFeed.find((item: any) => item.id === 'm-heart');
      expect(heartEntry.inlineAttachments).toHaveLength(1);
      expect(heartEntry.inlineAttachments[0]).toMatchObject({
        category: 'IMAGING',
        label: '胸部X光正侧位',
        url: expect.stringContaining(`/api/v1/shared-health/${created.token}/attachment/`),
      });
      // 完整化验指标与机器参考范围完整下发给医生
      expect(heartEntry.labItems[0]).toMatchObject({
        name: 'NT-proBNP',
        value: '1850',
        refRange: '0-900',
      });
      expect(JSON.stringify(pub)).not.toContain('cdn.example.com');

      // ④ 首屏安全红线同时包含食物过敏与 MDR1 高危基因警示，当前在吃药包含长期维持的匹莫苯丹
      expect(pub.safetyAlerts.geneticAlerts).toHaveLength(1);
      expect(pub.safetyAlerts.geneticAlerts[0].gene).toBe('MDR1');
      expect(pub.activeMedications).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            name: '匹莫苯丹',
            dose: '1.25mg/次',
          }),
        ]),
      );

      // ⑤ 支持单次记录精准分享（只分享 c-genetic 这一条记录时，其余 7 条病历及附件一律不进快照）
      await shareService.createShare(CUSTOMER_ID, DOG_ID, {
        contentMode: 'BOTH',
        audienceMode: 'FRIEND',
        scopeMode: 'SELECTED',
        selectedRecordIds: ['c-genetic'],
      });
      const singleSnap = prisma.dogHealthShareToken.create.mock.calls[1][0].data.snapshot;
      expect(singleSnap.audienceMode).toBe('FRIEND');
      expect(singleSnap.clinicalFeed).toHaveLength(1);
      expect(singleSnap.clinicalFeed[0].id).toBe('c-genetic');
      expect(singleSnap.attachments).toHaveLength(1);
      expect(JSON.stringify(singleSnap)).not.toContain('chest-xray.jpg');

      // ⑥ 支持就地更新草稿快照（一步直拉微信转发）与本机当面给医生看预览
      prisma.dogHealthShareToken.findFirst.mockResolvedValue({
        id: 'sh-1',
        dogId: DOG_ID,
        token: created.token,
        revokedAt: null,
      });
      prisma.dogHealthShareToken.update.mockResolvedValue({});
      const updated = await shareService.updateShare(
        CUSTOMER_ID,
        DOG_ID,
        created.token,
        {
          contentMode: 'SUMMARY',
          audienceMode: 'FRIEND',
        },
      );
      expect(updated.audienceMode).toBe('FRIEND');
      expect(updated.attachmentCount).toBe(0);

      const preview = await shareService.previewShare(CUSTOMER_ID, DOG_ID, {
        contentMode: 'BOTH',
        audienceMode: 'VET',
      });
      expect(preview.audienceMode).toBe('VET');
      expect(preview.clinicalFeed).toHaveLength(8);
    });

    it('症状短视频分享代理支持 iOS / 微信 <video> 必需的 HTTP 206 Byte-Range 分段流', async () => {
      const fakeVideoBytes = Buffer.from('0123456789abcdef');
      const originalFetch = global.fetch;
      global.fetch = jest.fn().mockResolvedValue({
        ok: true,
        headers: { get: () => 'video/mp4' },
        arrayBuffer: async () =>
          fakeVideoBytes.buffer.slice(
            fakeVideoBytes.byteOffset,
            fakeVideoBytes.byteOffset + fakeVideoBytes.byteLength,
          ),
      }) as any;

      try {
        const controller = new SharedHealthController({
          resolveAttachmentSource: jest.fn().mockResolvedValue({
            name: '夜间咳嗽.mp4',
            fileType: 'video',
            sourceUrl: 'https://cdn.example.com/medical-reports/cough.mp4',
          }),
        } as any);

        const headers: Record<string, string> = {};
        let statusCode = 200;
        let bodyBuf: Buffer | null = null;
        const res: any = {
          setHeader: (k: string, v: string) => {
            headers[k] = v;
          },
          status: (code: number) => {
            statusCode = code;
            return res;
          },
          end: (buf: Buffer) => {
            bodyBuf = buf;
          },
        };

        await controller.getSharedAttachment(
          'tok-123',
          '0',
          { headers: { range: 'bytes=4-9' } } as any,
          res,
        );

        expect(statusCode).toBe(206);
        expect(headers['Content-Type']).toBe('video/mp4');
        expect(headers['Accept-Ranges']).toBe('bytes');
        expect(headers['Content-Range']).toBe('bytes 4-9/16');
        expect(bodyBuf?.toString()).toBe('456789');
      } finally {
        global.fetch = originalFetch;
      }
    });
  });
});
