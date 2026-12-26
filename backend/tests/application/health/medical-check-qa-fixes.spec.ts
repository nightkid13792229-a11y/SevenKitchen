import { validate } from 'class-validator';
import { plainToInstance } from 'class-transformer';
import { Readable } from 'node:stream';
import { HealthService } from '../../../src/application/health/health.service';
import {
  HealthShareService,
  buildSnapshot,
} from '../../../src/application/health/health-share.service';
import { HealthTimelineService } from '../../../src/application/health/health-timeline.service';
import { SharedHealthController } from '../../../src/interfaces/controllers/shared-health.controller';
import { HealthShareRequestDto } from '../../../src/interfaces/controllers/health-share.controller';
import { StructuredAttachmentItemDto } from '../../../src/interfaces/dto/health/structured-attachment-item.dto';
import { TencentCosService } from '../../../src/infrastructure/services/tencent-cos.service';
import { HealthReportExtractionService } from '../../../src/application/health/health-report-extraction.service';
import { FollowUpReminderService } from '../../../src/application/health/followup-reminder.service';
import { StaffDogHealthService } from '../../../src/application/health/staff-dog-health.service';
import { VaccinePlanService } from '../../../src/application/health/vaccine-plan.service';
import {
  isMedicalRecordCurrentlyActive,
  shiftDateTextDays,
  toBeijingDateText,
} from '../../../src/domain/health/medical-activity';

describe('看病/检查与分享质检修复 · 后端回归测试集', () => {
  const DOG_ID = '11111111-1111-4111-8111-111111111111';
  const OTHER_DOG_ID = '99999999-9999-4999-8999-999999999999';
  const CUSTOMER_ID = '22222222-2222-4222-8222-222222222222';

  describe('C1. 多页 PDF 合并保留 specialMeta（基因/过敏专项信息）', () => {
    it('多页 GENETIC_REPORT PDF 合并时保留并合并各页 specialMeta.items', () => {
      const svc = new HealthReportExtractionService(
        {} as any,
        {} as any,
        {} as any,
        {} as any,
      );

      const merged = (svc as any).mergeMultiPageExtractionResults(
        [
          {
            pageNumber: 1,
            result: {
              documentType: 'GENETIC_REPORT',
              drafts: [
                {
                  checkupDate: '2026-12-01',
                  checkupType: 'GENETIC',
                  findings: 'MDR1 纯合突变',
                  hospitalName: '宠爱基因',
                  specialMeta: {
                    kind: 'GENETIC',
                    items: [
                      {
                        gene: 'MDR1',
                        label: '多药耐药基因(MDR1)',
                        outcome: 'HIGH_RISK',
                        rawResult: '纯合突变 (-/-)',
                        safetyAlert: '禁用伊维菌素',
                      },
                    ],
                  },
                },
              ],
              allergies: [],
              medicalConditions: [],
              ocrText: 'page1',
              warnings: [],
            },
          },
          {
            pageNumber: 2,
            result: {
              documentType: 'GENETIC_REPORT',
              drafts: [
                {
                  checkupDate: '2026-12-01',
                  checkupType: 'GENETIC',
                  findings: 'DM 正常',
                  hospitalName: '宠爱基因',
                  specialMeta: {
                    kind: 'GENETIC',
                    items: [
                      {
                        gene: 'DM',
                        label: '退行性脊髓病(DM)',
                        outcome: 'CLEAR',
                        rawResult: '正常 (+/+)',
                      },
                    ],
                  },
                },
              ],
              allergies: [],
              medicalConditions: [],
              ocrText: 'page2',
              warnings: [],
            },
          },
        ],
        2,
        'AUTO',
      );

      expect(merged.drafts).toHaveLength(1);
      expect(merged.drafts[0].specialMeta).toMatchObject({
        kind: 'GENETIC',
        items: expect.arrayContaining([
          expect.objectContaining({ gene: 'MDR1', outcome: 'HIGH_RISK' }),
          expect.objectContaining({ gene: 'DM', outcome: 'CLEAR' }),
        ]),
      });
    });
  });

  describe('C3 & C4. 附件 SSRF 防护 + 分享流式 Range / 416 / 后缀 Range / HEAD', () => {
    it('HealthService 写入时拒绝内网/元数据/非本站任意 URL，防止 SSRF', async () => {
      const cos = new TencentCosService({
        get: (k: string) => {
          if (k === 'COS_SECRET_ID') return 'sid';
          if (k === 'COS_SECRET_KEY') return 'skey';
          if (k === 'COS_BUCKET') return 'sevenkitchen-123';
          if (k === 'COS_REGION') return 'ap-guangzhou';
          if (k === 'COS_CDN_DOMAIN') return 'cdn.sevenkitchen.cloud';
          return '';
        },
      } as any);

      const service = new HealthService(
        {} as any,
        {} as any,
        {
          create: jest.fn(async (data: any) => ({
            id: 'm-ssrf',
            ...data,
            createdAt: new Date(),
            updatedAt: new Date(),
          })),
        } as any,
        {} as any,
        { findById: jest.fn().mockResolvedValue({ id: DOG_ID, ownerId: CUSTOMER_ID }) } as any,
        cos,
        {} as any,
      );

      await expect(
        service.createMedicalRecord(CUSTOMER_ID, {
          dogId: DOG_ID,
          visitDate: '2026-12-20',
          chiefComplaint: '测试',
          attachments: ['http://169.254.169.254/latest/meta-data/'],
        } as any),
      ).rejects.toThrow('不支持的附件地址');

      await expect(
        service.createMedicalRecord(CUSTOMER_ID, {
          dogId: DOG_ID,
          visitDate: '2026-12-20',
          chiefComplaint: '测试',
          attachmentItems: [
            {
              url: 'https://evil.attacker.com/leak.jpg',
              category: 'MEDICAL_DOC',
            },
          ],
        } as any),
      ).rejects.toThrow('不支持的附件地址');
    });

    it('SharedHealthController 拒绝内网/非可信源地址，并透传 Range 流式响应与 416 / HEAD', async () => {
      const originalFetch = global.fetch;
      const fetchMock = jest.fn();
      global.fetch = fetchMock as any;

      const cos = new TencentCosService({
        get: (k: string) => {
          if (k === 'COS_BUCKET') return 'sevenkitchen-123';
          if (k === 'COS_REGION') return 'ap-guangzhou';
          if (k === 'COS_CDN_DOMAIN') return 'cdn.sevenkitchen.cloud';
          return '';
        },
      } as any);

      try {
        // 1) SSRF URL 必须被拦在 fetch 之前
        const blockedController = new SharedHealthController(
          {
            resolveAttachmentSource: jest.fn().mockResolvedValue({
              name: 'evil.jpg',
              fileType: 'image',
              sourceUrl: 'http://127.0.0.1:3011/internal',
            }),
          } as any,
          cos,
        );
        const blockedRes: any = {
          setHeader: jest.fn(),
          status: jest.fn().mockReturnThis(),
          json: jest.fn(),
          end: jest.fn(),
        };
        await blockedController.getSharedAttachment(
          'tok',
          '0',
          { headers: {} } as any,
          blockedRes,
        );
        expect(fetchMock).not.toHaveBeenCalled();
        expect(blockedRes.status).toHaveBeenCalledWith(403);

        // 2) 上游支持 Range 时透传 Range 头并直接流式返回 206（不调用 arrayBuffer 读整文件）
        const streamBody = Readable.toWeb(Readable.from([Buffer.from('456789')]));
        const arrayBufferSpy = jest.fn();
        fetchMock.mockResolvedValueOnce({
          ok: true,
          status: 206,
          headers: new Headers({
            'content-type': 'video/mp4',
            'content-range': 'bytes 4-9/16',
            'content-length': '6',
          }),
          body: streamBody,
          arrayBuffer: arrayBufferSpy,
        });

        const controller = new SharedHealthController(
          {
            resolveAttachmentSource: jest.fn().mockResolvedValue({
              name: 'cough.mp4',
              fileType: 'video',
              sourceUrl: 'https://cdn.sevenkitchen.cloud/medical-reports/cough.mp4',
            }),
          } as any,
          cos,
        );

        const headers: Record<string, string> = {};
        let statusCode = 200;
        const chunks: Buffer[] = [];
        const res: any = {
          setHeader: (k: string, v: string) => {
            headers[k] = v;
          },
          status: (code: number) => {
            statusCode = code;
            return res;
          },
          on: jest.fn(),
          once: jest.fn(),
          emit: jest.fn(),
          write: (chunk: Buffer) => {
            chunks.push(Buffer.from(chunk));
            return true;
          },
          end: (chunk?: Buffer) => {
            if (chunk) chunks.push(Buffer.from(chunk));
          },
        };

        await controller.getSharedAttachment(
          'tok',
          '0',
          { method: 'GET', headers: { range: 'bytes=4-9' } } as any,
          res,
        );

        expect(fetchMock).toHaveBeenCalledWith(
          'https://cdn.sevenkitchen.cloud/medical-reports/cough.mp4',
          expect.objectContaining({
            redirect: 'error',
            headers: expect.objectContaining({ Range: 'bytes=4-9' }),
          }),
        );
        expect(arrayBufferSpy).not.toHaveBeenCalled();
        expect(statusCode).toBe(206);
        expect(headers['Content-Range']).toBe('bytes 4-9/16');
        expect(Buffer.concat(chunks).toString()).toBe('456789');

        // 3) 上游返回 416 时透传 416
        fetchMock.mockResolvedValueOnce({
          ok: false,
          status: 416,
          headers: new Headers({ 'content-range': 'bytes */16' }),
          body: null,
        });
        let status416 = 200;
        const res416: any = {
          setHeader: jest.fn(),
          status: (c: number) => {
            status416 = c;
            return res416;
          },
          end: jest.fn(),
        };
        await controller.getSharedAttachment(
          'tok',
          '0',
          { method: 'GET', headers: { range: 'bytes=999-1000' } } as any,
          res416,
        );
        expect(status416).toBe(416);

        // 4) HEAD 请求返回元数据且不读正文
        fetchMock.mockResolvedValueOnce({
          ok: true,
          status: 200,
          headers: new Headers({
            'content-type': 'video/mp4',
            'content-length': '102400',
          }),
          body: null,
        });
        const headHeaders: Record<string, string> = {};
        const headRes: any = {
          setHeader: (k: string, v: string) => {
            headHeaders[k] = v;
          },
          status: jest.fn().mockReturnThis(),
          end: jest.fn(),
        };
        await controller.headSharedAttachment(
          'tok',
          '0',
          { method: 'HEAD', headers: {} } as any,
          headRes,
        );
        expect(headHeaders['Content-Length']).toBe('102400');
        expect(headHeaders['Accept-Ranges']).toBe('bytes');
      } finally {
        global.fetch = originalFetch;
      }
    });
  });

  describe('C5 & C8 & I4 & I6. HealthShareService 契约对齐、私有过敏原件签名、FILES/SELECTED 严格隔离与并发撤销', () => {
    it('clinicalFeed 输出 statusLabel、activeMedications 带 startDate/endDate、兼容 riskLevel 基因预警、FILES 模式剥离正文、SELECTED 过滤 summary、私有过敏 key 自动签发', async () => {
      const prisma: any = {
        dog: {
          findUnique: jest.fn().mockResolvedValue({
            id: DOG_ID,
            ownerId: CUSTOMER_ID,
            name: '喜乐',
            breedId: null,
            birthday: new Date('2022-01-01'),
            gender: 'FEMALE',
            isNeutered: true,
            currentWeightKg: 8.5,
          }),
        },
        medicalRecord: {
          findMany: jest.fn().mockResolvedValue([
            {
              id: 'm1',
              visitDate: new Date('2026-12-20'),
              chiefComplaint: '咳嗽',
              diagnosis: '气管炎',
              status: 'TREATING',
              medications: ['多西环素'],
              medicationItems: [
                {
                  name: '多西环素',
                  mode: 'DAILY',
                  freq: 2,
                  days: 10,
                  startDate: '2026-12-20',
                },
              ],
              attachments: [],
            },
            {
              id: 'm2',
              visitDate: new Date('2026-10-01'),
              chiefComplaint: '拉稀',
              diagnosis: '急性肠胃炎',
              status: 'TREATING',
              medications: [],
              attachments: [],
            },
          ]),
        },
        checkupRecord: {
          findMany: jest.fn().mockResolvedValue([
            {
              id: 'c-gene',
              checkupDate: new Date('2026-06-01'),
              checkupType: 'GENETIC',
              findings: 'MDR1 高危',
              specialMeta: {
                kind: 'GENETIC',
                items: [
                  {
                    gene: 'MDR1',
                    label: '多药耐药基因',
                    riskLevel: 'HIGH_RISK',
                    clinicalNote: '禁用伊维菌素',
                  },
                ],
              },
              attachments: [],
            },
          ]),
        },
        allergyRecord: { findMany: jest.fn().mockResolvedValue([]) },
        allergyReport: {
          findMany: jest.fn().mockResolvedValue([
            {
              id: 'ar-1',
              testDate: new Date('2026-11-01'),
              institution: '宠爱实验室',
              summary: '过敏检测',
              attachments: ['custom-recipe-sensitive-attachments/allergy-1.pdf'],
            },
          ]),
        },
        vaccineRecord: { findMany: jest.fn().mockResolvedValue([]) },
        antibodyTestRecord: { findMany: jest.fn().mockResolvedValue([]) },
        weightRecord: { findMany: jest.fn().mockResolvedValue([]) },
        dogHealthShareToken: {
          create: jest.fn().mockImplementation(async ({ data }: any) => ({
            id: 'sh-1',
            ...data,
            createdAt: new Date(),
            revokedAt: null,
          })),
          findUnique: jest.fn(),
          findFirst: jest.fn(),
          updateMany: jest.fn(),
        },
      };

      const cosMock: any = {
        getSignedUrl: jest
          .fn()
          .mockResolvedValue('https://bucket.cos.ap-guangzhou.myqcloud.com/custom-recipe-sensitive-attachments/allergy-1.pdf?sign=ok'),
        getSensitiveMediaUrl: jest
          .fn()
          .mockReturnValue('https://api.sevenkitchen.cloud/api/v1/media/sensitive/tok123?ext=pdf'),
        isOwnedAssetUrl: jest.fn().mockReturnValue(true),
        extractKey: jest.fn((v: string) => v),
      };

      const timeline = new HealthTimelineService(prisma);
      const service = new HealthShareService(prisma, timeline, cosMock);

      // 1) BOTH 全量：statusLabel + activeMedications.startDate/endDate + 兼容 riskLevel 基因预警
      const created = await service.createShare(CUSTOMER_ID, DOG_ID, {
        contentMode: 'BOTH',
        audienceMode: 'VET',
      });
      const snapBoth = prisma.dogHealthShareToken.create.mock.calls[0][0].data.snapshot;
      prisma.dogHealthShareToken.findUnique.mockResolvedValue({
        id: 'sh-1',
        token: created.token,
        snapshot: snapBoth,
        revokedAt: null,
      });

      const pub = await service.getPublicShare(created.token);
      const medItem = pub.clinicalFeed.find((x: any) => x.id === 'm1');
      expect(medItem.statusLabel).toBe('治疗中');
      expect(medItem.statusCode).toBe('TREATING');
      expect(pub.activeMedications[0]).toMatchObject({
        name: '多西环素',
        startDate: '2026-12-20',
        endDate: '2026-12-29',
      });
      expect(pub.safetyAlerts.geneticAlerts).toHaveLength(1);
      expect(pub.safetyAlerts.geneticAlerts[0]).toMatchObject({
        gene: 'MDR1',
        safetyAlert: '禁用伊维菌素',
      });

      // 2) resolveAttachmentSource 自动签发私有 AllergyReport COS key
      const resolvedAtt = await service.resolveAttachmentSource(created.token, 0);
      expect(resolvedAtt.sourceUrl).toMatch(/^https:\/\//);
      expect(cosMock.getSignedUrl).toHaveBeenCalledWith(
        'custom-recipe-sensitive-attachments/allergy-1.pdf',
        expect.any(Number),
      );

      // 3) previewShare 将私有 COS key 转为可信代理 URL（不把裸 key 吐给前端）
      const preview = await service.previewShare(CUSTOMER_ID, DOG_ID, {
        contentMode: 'BOTH',
        audienceMode: 'VET',
      });
      expect(preview.attachments[0].url).toContain('/api/v1/media/sensitive/');

      // 4) SELECTED 模式：summary.ongoingConditions / recentVisits 不能泄露未选中的 m2
      await service.createShare(CUSTOMER_ID, DOG_ID, {
        contentMode: 'BOTH',
        audienceMode: 'FRIEND',
        scopeMode: 'SELECTED',
        selectedRecordIds: ['m1'],
      });
      const snapSelected = prisma.dogHealthShareToken.create.mock.calls[1][0].data.snapshot;
      expect(JSON.stringify(snapSelected.summary)).not.toContain('急性肠胃炎');
      expect(JSON.stringify(snapSelected.summary)).toContain('气管炎');

      // 5) FILES 模式：不携带 summary 文字和 clinicalFeed 文字
      const filesSnap = buildSnapshot({
        summary: {
          dog: { name: '喜乐' },
          allergies: [{ allergen: '鸡肉' }],
          ongoingConditions: [{ id: 'm1', diagnosis: '气管炎' }],
        },
        contentMode: 'FILES',
        sections: ['allergies', 'ongoing'],
        clinicalFeed: [medItem],
        attachments: [
          {
            label: '报告',
            name: '报告 1',
            sourceUrl: 'https://cdn.sevenkitchen.cloud/a.jpg',
          },
        ],
      });
      expect(filesSnap.summary).toEqual({});
      expect(filesSnap.clinicalFeed).toEqual([]);
      expect(filesSnap.attachments).toHaveLength(1);

      // 6) updateShare 使用原子 updateMany，并发撤销后 count=0 抛 NotFoundException
      prisma.dogHealthShareToken.findFirst.mockResolvedValue({
        id: 'sh-1',
        dogId: DOG_ID,
        token: created.token,
        revokedAt: null,
      });
      prisma.dogHealthShareToken.updateMany.mockResolvedValue({ count: 0 });
      await expect(
        service.updateShare(CUSTOMER_ID, DOG_ID, created.token, {
          contentMode: 'SUMMARY',
        }),
      ).rejects.toThrow('Share not found');
    });
  });

  describe('C6 & I1. convertHealthRecord 保留4个新字段与子记录重挂 + parentRecordId 归属与防环校验', () => {
    it('拒绝跨狗 parentRecordId、自引用与环路引用', async () => {
      const records = new Map<string, any>([
        ['rec-a', { id: 'rec-a', dogId: DOG_ID, parentRecordId: 'rec-b', visitDate: new Date('2026-12-10'), attachments: [] }],
        ['rec-b', { id: 'rec-b', dogId: DOG_ID, parentRecordId: null, visitDate: new Date('2026-12-09'), attachments: [] }],
        ['rec-other', { id: 'rec-other', dogId: OTHER_DOG_ID, parentRecordId: null, visitDate: new Date('2026-12-08'), attachments: [] }],
      ]);

      const medicalRepo: any = {
        findById: jest.fn(async (id: string) => records.get(id) || null),
        create: jest.fn(async (data: any) => ({
          id: 'rec-new',
          ...data,
          createdAt: new Date(),
          updatedAt: new Date(),
        })),
        update: jest.fn(async (id: string, patch: any) => ({
          ...records.get(id),
          ...patch,
          createdAt: new Date(),
          updatedAt: new Date(),
        })),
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

      // 跨狗父记录
      await expect(
        service.createMedicalRecord(CUSTOMER_ID, {
          dogId: DOG_ID,
          visitDate: '2026-12-12',
          chiefComplaint: '复查',
          parentRecordId: 'rec-other',
        } as any),
      ).rejects.toThrow('关联的初诊记录不存在或不属于当前狗狗');

      // 自引用
      await expect(
        service.updateMedicalRecord('rec-b', CUSTOMER_ID, {
          parentRecordId: 'rec-b',
        } as any),
      ).rejects.toThrow('复诊不能关联记录自身');

      // 环路引用：rec-b -> rec-a -> rec-b
      await expect(
        service.updateMedicalRecord('rec-b', CUSTOMER_ID, {
          parentRecordId: 'rec-a',
        } as any),
      ).rejects.toThrow('复诊关联不能形成循环');
    });

    it('convertHealthRecord 互转保留 attachmentItems / entrySource / specialMeta / parentRecordId 并清理子记录悬空引用', async () => {
      const txMedicalUpdateMany = jest.fn().mockResolvedValue({ count: 1 });
      const txCheckupCreate = jest.fn().mockImplementation(async ({ data }: any) => ({
        id: 'chk-new',
        ...data,
        createdAt: new Date(),
        updatedAt: new Date(),
      }));
      const txMedicalDelete = jest.fn().mockResolvedValue({});

      const prisma: any = {
        $transaction: jest.fn(async (fn: any) =>
          fn({
            checkupRecord: { create: txCheckupCreate },
            followUpReminderLog: { updateMany: jest.fn() },
            customerMessage: { updateMany: jest.fn() },
            medicalRecord: {
              updateMany: txMedicalUpdateMany,
              delete: txMedicalDelete,
            },
          }),
        ),
      };

      const medicalRepo: any = {
        findById: jest.fn().mockResolvedValue({
          id: 'med-src',
          dogId: DOG_ID,
          visitDate: new Date('2026-12-10'),
          chiefComplaint: '体检发现指标高',
          diagnosis: 'MDR1基因突变',
          parentRecordId: 'med-root',
          entrySource: 'REPORT_AI',
          attachments: ['https://cdn.sevenkitchen.cloud/r1.pdf'],
          attachmentItems: [
            {
              url: 'https://cdn.sevenkitchen.cloud/r1.pdf',
              category: 'SPECIAL_REPORT',
              label: '基因报告',
              fileType: 'pdf',
            },
          ],
        }),
      };

      const service = new HealthService(
        {} as any,
        {} as any,
        medicalRepo,
        {} as any,
        { findById: jest.fn().mockResolvedValue({ id: DOG_ID, ownerId: CUSTOMER_ID }) } as any,
        { deleteImage: jest.fn() } as any,
        prisma,
      );

      const res = await service.convertHealthRecord(DOG_ID, CUSTOMER_ID, {
        sourceType: 'medical',
        sourceId: 'med-src',
        targetType: 'checkup',
        checkupType: 'GENETIC',
        specialMeta: { kind: 'GENETIC', items: [{ gene: 'MDR1', outcome: 'HIGH_RISK' }] },
      } as any);

      expect(txCheckupCreate).toHaveBeenCalledWith({
        data: expect.objectContaining({
          entrySource: 'REPORT_AI',
          specialMeta: { kind: 'GENETIC', items: [{ gene: 'MDR1', outcome: 'HIGH_RISK' }] },
          attachmentItems: expect.arrayContaining([
            expect.objectContaining({ category: 'SPECIAL_REPORT', label: '基因报告' }),
          ]),
        }),
      });
      // 子记录原本指向 med-src，删除 med-src 前必须重挂或清空
      expect(txMedicalUpdateMany).toHaveBeenCalledWith({
        where: { dogId: DOG_ID, parentRecordId: 'med-src' },
        data: { parentRecordId: 'med-root' },
      });
      expect(res.targetType).toBe('checkup');
    });
  });

  describe('I2 & I3 & I5 & I6. DTO 校验、COS 显式文件名优先、空 diagnosis 下游兜底', () => {
    it('StructuredAttachmentItemDto 兼容 name 与 <1s 视频 durationSec，HealthShareRequestDto 校验数组上限', async () => {
      const attDto = plainToInstance(StructuredAttachmentItemDto, {
        url: 'https://cdn.sevenkitchen.cloud/v.mp4',
        name: '咳嗽短视频',
        fileType: 'video',
        durationSec: 0.6,
      });
      const attErrors = await validate(attDto);
      expect(attErrors).toHaveLength(0);

      const shareDto = plainToInstance(HealthShareRequestDto, {
        contentMode: 'INVALID_MODE',
        selectedRecordIds: Array.from({ length: 101 }, (_, i) => `id-${i}`),
      });
      const shareErrors = await validate(shareDto);
      expect(shareErrors.length).toBeGreaterThan(0);
    });

    it('TencentCosService.uploadImage 优先使用显式 filename 而非无后缀的 file.originalname', () => {
      const cos = new TencentCosService({
        get: (k: string) => (k === 'COS_REGION' ? 'ap-guangzhou' : 'dummy'),
      } as any);
      // 模拟微信临时文件 originalname 无扩展名，controller 传入解析后的 filename="clip.mp4"
      const resolvedName = (cos as any).resolveUploadOriginalName(
        { buffer: Buffer.from('x'), originalname: 'wxfile_tmp_123456' },
        'clip.mp4',
      );
      expect((cos as any).getFileExtension(resolvedName)).toBe('mp4');
    });

    it('FollowUpReminderService 与 StaffDogHealthService 在 diagnosis 为空时兜底使用 chiefComplaint', async () => {
      const prismaReminder: any = {
        systemSetting: { findUnique: jest.fn().mockResolvedValue(null) },
        dog: {
          findMany: jest.fn().mockResolvedValue([
            {
              id: DOG_ID,
              name: '豆豆',
              medicalRecords: [
                {
                  id: 'm-empty-diag',
                  diagnosis: '',
                  chiefComplaint: '呕吐拉稀两天',
                  hospitalName: '爱宠医院',
                  medications: [],
                  followUpDate: new Date(Date.now() + 86400000),
                  status: 'TREATING',
                },
              ],
              checkupRecords: [],
            },
          ]),
        },
        followUpReminderSubscription: { findMany: jest.fn().mockResolvedValue([]) },
      };
      const reminderSvc = new FollowUpReminderService(prismaReminder, {} as any);
      const list = await reminderSvc.getCustomerSummary(CUSTOMER_ID);
      expect(list.items[0].title).toBe('呕吐拉稀两天');

      const prismaStaff: any = {
        dog: {
          findUnique: jest.fn().mockResolvedValue({
            id: DOG_ID,
            name: '豆豆',
            breedId: null,
            birthday: new Date('2022-01-01'),
            bcsScore: 5,
            currentWeightKg: 10,
            medicalHistory: '',
            healthTagOverrides: null,
            medicalRecords: [
              {
                id: 'm-empty-diag',
                visitDate: new Date('2026-12-20'),
                diagnosis: '',
                chiefComplaint: '频繁干呕',
                attachments: ['https://cdn.sevenkitchen.cloud/v.mp4'],
                attachmentItems: [
                  {
                    url: 'https://cdn.sevenkitchen.cloud/v.mp4',
                    category: 'SYMPTOM_VIDEO',
                    fileType: 'video',
                  },
                ],
              },
            ],
            checkupRecords: [],
            allergyRecords: [],
            allergyReports: [],
            vaccineRecords: [],
            weightRecords: [],
            dietPreferences: [],
          }),
        },
        customRecipeOrder: { findMany: jest.fn().mockResolvedValue([]) },
        medicalRecord: { findFirst: jest.fn().mockResolvedValue(null) },
        checkupRecord: { findFirst: jest.fn().mockResolvedValue(null) },
        allergyRecord: { findFirst: jest.fn().mockResolvedValue(null) },
        vaccineRecord: { findFirst: jest.fn().mockResolvedValue(null) },
        weightRecord: { findFirst: jest.fn().mockResolvedValue(null) },
        dogDietPreferenceChange: { findFirst: jest.fn().mockResolvedValue(null) },
      };
      const staffSvc = new StaffDogHealthService(
        prismaStaff,
        {
          getVisitSummaryForStaff: jest.fn().mockResolvedValue({
            dog: { ageText: '2岁' },
          }),
        } as any,
        {} as any,
      );
      const overview = await staffSvc.getHealthOverview(DOG_ID, { includeAnalysis: false });
      expect(overview.attachments[0].recordLabel).toBe('频繁干呕');
    });
  });

  describe('去手动状态管理 · 客观活跃度自动判定', () => {
    it('半年前默认 TREATING 且无在吃药/无复诊的旧病不再算 isOngoing，有长期维持药或未来复诊日的记录自动活跃', async () => {
      const futureDate = new Date(Date.now() + 5 * 86400000);
      const oldDate = new Date(Date.now() - 180 * 86400000);
      const prisma: any = {
        dog: {
          findUnique: jest.fn().mockResolvedValue({
            id: DOG_ID,
            ownerId: CUSTOMER_ID,
            name: '豆包',
          }),
        },
        medicalRecord: {
          findMany: jest.fn().mockResolvedValue([
            {
              id: 'm-old-cold',
              visitDate: oldDate,
              status: 'TREATING',
              diagnosis: '半年前轻度感冒',
              medications: ['感冒灵'],
              medicationItems: [
                {
                  name: '感冒灵',
                  mode: 'DAILY',
                  days: 5,
                  startDate: oldDate.toISOString().slice(0, 10),
                },
              ],
              attachments: [],
            },
            {
              id: 'm-active-followup',
              visitDate: new Date(),
              status: 'TREATING',
              diagnosis: '急性肠胃炎',
              followUpDate: futureDate,
              medications: [],
              attachments: [],
            },
            {
              id: 'm-long-term',
              visitDate: oldDate,
              status: 'TREATING',
              diagnosis: '心脏瓣膜护理',
              medications: ['匹莫苯丹'],
              medicationItems: [{ name: '匹莫苯丹', mode: 'LONG_TERM' }],
              attachments: [],
            },
          ]),
        },
        checkupRecord: { findMany: jest.fn().mockResolvedValue([]) },
        vaccineRecord: { findMany: jest.fn().mockResolvedValue([]) },
        allergyRecord: { findMany: jest.fn().mockResolvedValue([]) },
        allergyReport: { findMany: jest.fn().mockResolvedValue([]) },
      };

      const timelineStub: any = {
        getVisitSummary: jest.fn().mockResolvedValue({
          dog: { id: DOG_ID, name: '豆包' },
          allergies: [],
          ongoingConditions: [],
          recentVisits: [],
          recentCheckups: [],
        }),
      };

      const shareSvc = new HealthShareService(prisma, timelineStub);
      const preview = await shareSvc.previewShare(CUSTOMER_ID, DOG_ID, {
        audienceMode: 'VET',
        scopeMode: 'ALL',
        contentMode: 'BOTH',
        sections: ['visits', 'ongoing'],
      });

      const feed = ((preview as any).clinicalFeed || (preview as any).snapshot?.clinicalFeed || []) as any[];
      const activeMeds = ((preview as any).activeMedications || (preview as any).snapshot?.activeMedications || []) as any[];
      const byId = new Map(feed.map((item) => [item.id, item]));
      expect(byId.get('m-old-cold')?.isOngoing).toBe(false);
      expect(byId.get('m-old-cold')?.statusLabel).toBe('');
      expect(byId.get('m-active-followup')?.isOngoing).toBe(true);
      expect(byId.get('m-long-term')?.isOngoing).toBe(true);
      expect(activeMeds.map((m) => m.name)).toEqual([
        '匹莫苯丹',
      ]);
    });

    it('当天用两段式极简表单记下的急病（无复诊无用药）在分享单和照护卡中自动算作 isOngoing', async () => {
      const todayText = toBeijingDateText();
      const prisma: any = {
        dog: {
          findUnique: jest.fn().mockResolvedValue({
            id: DOG_ID,
            ownerId: CUSTOMER_ID,
            name: '豆包',
          }),
        },
        medicalRecord: {
          findMany: jest.fn().mockResolvedValue([
            {
              id: 'm-today-acute',
              visitDate: new Date(`${todayText}T00:00:00.000Z`),
              status: 'TREATING',
              chiefComplaint: '呕吐黄水、软便',
              diagnosis: '',
              medications: [],
              medicationItems: [],
              followUpDate: null,
              attachments: [],
            },
          ]),
        },
        checkupRecord: { findMany: jest.fn().mockResolvedValue([]) },
        vaccineRecord: { findMany: jest.fn().mockResolvedValue([]) },
        allergyRecord: { findMany: jest.fn().mockResolvedValue([]) },
        allergyReport: { findMany: jest.fn().mockResolvedValue([]) },
      };
      const timelineStub: any = {
        getVisitSummary: jest.fn().mockResolvedValue({
          dog: { id: DOG_ID, name: '豆包' },
          allergies: [],
          ongoingConditions: [],
          recentVisits: [],
          recentCheckups: [],
        }),
      };

      const shareSvc = new HealthShareService(prisma, timelineStub);
      const preview = await shareSvc.previewShare(CUSTOMER_ID, DOG_ID, {
        audienceMode: 'FRIEND',
        scopeMode: 'ALL',
        contentMode: 'BOTH',
        sections: ['ongoing'],
      });
      const feed = ((preview as any).clinicalFeed || []) as any[];
      expect(feed).toHaveLength(1);
      expect(feed[0].id).toBe('m-today-acute');
      expect(feed[0].isOngoing).toBe(true);
    });

    it('VaccinePlanService 命中 200 天前开具的 LONG_TERM 长期药，且过滤 IN_CLINIC / RECOVERED / 超期 1 天的疗程', async () => {
      const todayText = toBeijingDateText();
      const old200 = new Date(`${shiftDateTextDays(todayText, -200)}T00:00:00.000Z`);
      const finished6DaysAgo = shiftDateTextDays(todayText, -20);
      const baseDog = {
        id: DOG_ID,
        ownerId: CUSTOMER_ID,
        name: '豆包',
        birthday: new Date('2023-01-01T00:00:00.000Z'),
      };
      const makePlan = async (medicalRecords: any[]) => {
        const prisma: any = {
          dog: { findUnique: jest.fn().mockResolvedValue(baseDog) },
          vaccineRecord: { findMany: jest.fn().mockResolvedValue([]) },
          vaccineDecision: { findMany: jest.fn().mockResolvedValue([]) },
          antibodyTestRecord: { findMany: jest.fn().mockResolvedValue([]) },
          medicalRecord: { findMany: jest.fn().mockResolvedValue(medicalRecords) },
        };
        const svc = new VaccinePlanService(prisma);
        return svc.getPlan(CUSTOMER_ID, DOG_ID);
      };

      // 1) 200 天前的长期维持用药（泼尼松）必须触发疫苗安全提醒
      const withLongTerm = await makePlan([
        {
          id: 'm-steroid',
          visitDate: old200,
          status: 'TREATING',
          diagnosis: '免疫介导皮肤病',
          medicationItems: [{ name: '泼尼松', mode: 'LONG_TERM' }],
        },
      ]);
      expect(withLongTerm.safetyAlerts.recentMedical).toMatchObject({
        recordId: 'm-steroid',
        hasActiveMedication: true,
      });

      // 2) 仅院内单次打针、已康复带未来复诊、或 5 天疗程已过第 6 天的记录不触发
      const withNonActive = await makePlan([
        {
          id: 'm-in-clinic',
          visitDate: old200,
          status: 'TREATING',
          diagnosis: '皮肤止痒针',
          medicationItems: [{ name: '塞妥维', mode: 'IN_CLINIC', startDate: shiftDateTextDays(todayText, -200), days: 300 }],
        },
        {
          id: 'm-recovered-future',
          visitDate: old200,
          status: 'RECOVERED',
          diagnosis: '旧病已康复',
          followUpDate: new Date(`${shiftDateTextDays(todayText, 5)}T00:00:00.000Z`),
          medicationItems: [],
        },
        {
          id: 'm-ended-course',
          visitDate: new Date(`${finished6DaysAgo}T00:00:00.000Z`),
          status: 'TREATING',
          diagnosis: '已结束疗程',
          medicationItems: [{ name: '阿莫西林', mode: 'DAILY', startDate: finished6DaysAgo, days: 5 }],
        },
      ]);
      expect(withNonActive.safetyAlerts.recentMedical).toBeNull();
    });

    it('北京时间跨午夜判定（UTC 20:00 = 北京次日 04:00）与闭区间疗程边界精准无偏移', () => {
      // UTC 2026-12-26 20:00:00 = 北京时间 2026-12-27 04:00:00
      const utcLateNight = new Date('2026-12-26T20:00:00.000Z');
      expect(toBeijingDateText(utcLateNight)).toBe('2026-12-27');

      // 5 天疗程从 2026-12-01 开始：第 5 天 (12-05) 活跃，第 6 天 (12-06) 若已过 14 天近访则结束
      const rec = {
        visitDate: new Date('2026-11-10T00:00:00.000Z'),
        status: 'TREATING',
        medicationItems: [{ name: '药A', mode: 'DAILY', startDate: '2026-12-01', days: 5 }],
      };
      expect(isMedicalRecordCurrentlyActive(rec, '2026-12-05')).toBe(true);
      expect(isMedicalRecordCurrentlyActive(rec, '2026-12-06')).toBe(false);
    });

    it('FollowUpReminderService 防重复拼接“检查复查复查”、安全折叠多行文字并在异常 43101 时归零额度', async () => {
      const now = new Date('2026-12-26T01:35:00.000Z'); // 北京 2026-12-26 09:35
      const tomorrow = new Date('2026-12-27T00:00:00.000Z');
      const subUpdate = jest.fn().mockResolvedValue({});
      const sendSubscriptionMessage = jest
        .fn()
        .mockResolvedValueOnce({ success: true })
        .mockRejectedValueOnce(new Error('43101 user refuse to accept the msg'));

      const prisma: any = {
        globalConfig: {
          findUnique: jest.fn().mockResolvedValue({
            wechatTemplateFollowUpReminder: 'tpl-fu-1',
          }),
        },
        supplementShopConfig: {
          findUnique: jest.fn().mockResolvedValue({
            wechatTemplateScheduled: 'tpl-fu-1',
          }),
        },
        medicalRecord: {
          findMany: jest.fn().mockResolvedValue([
            {
              id: 'm-1',
              diagnosis: '急性胃肠炎\n需禁食观察\n复查血常规是否恢复正常指标确认',
              followUpDate: tomorrow,
              dog: {
                id: DOG_ID,
                name: '  豆包  ',
                ownerId: CUSTOMER_ID,
                owner: { id: CUSTOMER_ID, wechatOpenid: 'openid-1' },
              },
            },
          ]),
        },
        checkupRecord: {
          findMany: jest.fn().mockResolvedValue([
            {
              id: 'c-1',
              findings: '',
              followUpDate: tomorrow,
              dog: {
                id: DOG_ID,
                name: '豆包',
                ownerId: CUSTOMER_ID,
                owner: { id: CUSTOMER_ID, wechatOpenid: 'openid-1' },
              },
            },
          ]),
        },
        followUpReminderLog: {
          findUnique: jest.fn().mockResolvedValue(null),
          create: jest.fn().mockResolvedValue({ id: 'log-1' }),
          update: jest.fn().mockResolvedValue({}),
        },
        followUpReminderSubscription: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'sub-1',
            remainingQuota: 2,
            templateId: 'tpl-fu-1',
          }),
          update: subUpdate,
        },
      };

      const msgSvc: any = { send: jest.fn().mockResolvedValue(true) };
      const wechatSvc: any = { sendSubscriptionMessage };
      const svc = new FollowUpReminderService(prisma, msgSvc, wechatSvc);

      await svc.runDailyReminders({ now });

      // 第 1 条（medical）：换行被折叠成单空格且截断到 <= 20 字符；名称去首尾空白
      const call1Data = sendSubscriptionMessage.mock.calls[0][0].data;
      expect(call1Data.thing1.value).toBe('豆包');
      expect(call1Data.thing2.value).not.toMatch(/[\r\n]/);
      expect(Array.from(call1Data.thing2.value).length).toBeLessThanOrEqual(20);

      // 第 2 条（checkup 空 findings）：不会拼出“检查复查复查”
      const call2Data = sendSubscriptionMessage.mock.calls[1][0].data;
      expect(call2Data.thing2.value).toBe('检查复查');

      // 第 2 条抛出 43101 异常后，remainingQuota 被归零
      expect(subUpdate).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'sub-1' },
          data: { remainingQuota: 0 },
        }),
      );
    });
  });
});
