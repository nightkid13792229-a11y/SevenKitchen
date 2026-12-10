import { Logger } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import PDFDocument from 'pdfkit';
import {
  dedupeStructuredLabItems,
  evaluateCrossPageEntityConsistency,
  evaluateLabDoubts,
  isAbnormalLabFlag,
  isLabTitleLine,
  parseLabTextToStructuredItems,
} from '../../../src/domain/health/structured-lab';
import {
  HEALTH_REPORT_OCR_PROVIDER,
  HealthReportExtractionService,
  normalizeDrafts,
} from '../../../src/application/health/health-report-extraction.service';
import { HealthExtractionQuotaService } from '../../../src/application/health/health-extraction-quota.service';
import { AgentProviderConfigService } from '../../../src/application/nutrition-governance/agent-provider-config.service';

async function buildSamplePdfBuffer(text = ''): Promise<Buffer> {
  return new Promise((resolve) => {
    const doc = new PDFDocument({ size: [300, 140] });
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    if (text) {
      doc.fontSize(16).text(text, 20, 20);
    } else {
      doc.rect(20, 20, 80, 40).stroke();
    }
    doc.end();
  });
}

describe('结构化化验解析与 8 项准确度堵漏 + 5 项疑点自检', () => {
  it('识别全口径异常标记（H/L/↑/↓/+/++/+++/阳性/弱阳性/强阳性/异常/*）', () => {
    for (const flag of [
      'H',
      'L',
      'HIGH',
      'LOW',
      '↑',
      '↓',
      '+',
      '++',
      '+++',
      '阳性',
      '弱阳性',
      '强阳性',
      '异常',
      '*',
    ]) {
      expect(isAbnormalLabFlag(flag)).toBe(true);
    }
    for (const ok of ['正常', '阴性', 'NEG', '-', '']) {
      expect(isAbnormalLabFlag(ok)).toBe(false);
    }
  });

  it('定性化验行不被误判为分组小标题', () => {
    expect(isLabTitleLine('尿常规')).toBe(true);
    expect(isLabTitleLine('血生化')).toBe(true);
    expect(isLabTitleLine('尿蛋白(PRO) 阴性')).toBe(false);
    expect(isLabTitleLine('犬胰腺炎试纸(cPL) 阳性')).toBe(false);
    expect(isLabTitleLine('隐血 +++')).toBe(false);

    const parsed = parseLabTextToStructuredItems(
      '尿常规\n尿蛋白(PRO) 阴性\n犬胰腺炎试纸(cPL) 阳性\n隐血 +++',
    );
    expect(parsed).toHaveLength(3);
    expect(parsed[0]).toMatchObject({
      group: '尿常规',
      name: '尿蛋白(PRO)',
      value: '阴性',
      abnormal: false,
    });
    expect(parsed[1]).toMatchObject({
      name: '犬胰腺炎试纸(cPL)',
      value: '阳性',
      abnormal: true,
    });
    expect(parsed[2]).toMatchObject({
      name: '隐血',
      abnormal: true,
    });
  });

  it('去重保留括号后缀（总钙 vs 离子钙）且跨页同项不同值标黄存疑', () => {
    const items = dedupeStructuredLabItems([
      { name: '钙(总钙)', value: '2.5', unit: 'mmol/L', page: 1 },
      { name: '钙(离子钙)', value: '1.3', unit: 'mmol/L', page: 1 },
      { name: 'ALT', value: '88', unit: 'U/L', page: 1 },
      { name: 'ALT', value: '144', unit: 'U/L', page: 2, flag: 'H' },
    ]);

    expect(items).toHaveLength(4);
    expect(items.filter((i) => i.name.includes('钙'))).toHaveLength(2);
    const alts = items.filter((i) => i.name === 'ALT');
    expect(alts).toHaveLength(2);
    expect(alts[0].doubtReason).toContain('跨页数值不一致');
    expect(alts[1].doubtReason).toContain('跨页数值不一致');
  });

  it('触发 5 项自动化疑点自检与跨页宠物名/日期对比', () => {
    const evaluated = evaluateLabDoubts(
      [
        { name: 'ALT', value: '10-100', unit: 'U/L', refRange: '10-100' },
        { name: 'BUN', value: '15.0', unit: 'mmol/L', refRange: '2.5-9.6' }, // 超范围未标异常
        { name: 'AST', value: '30', unit: 'U/L', refRange: '15-50', flag: '偏高' }, // 范围内标异常
        { name: 'CREA', value: '95' }, // 缺单位
      ],
      ['ALT 一行有些模糊'],
    );

    expect(evaluated[0].doubtReason).toContain('误抄成了参考范围');
    expect(evaluated[1].doubtReason).toContain('超出参考范围但未标异常');
    expect(evaluated[2].doubtReason).toContain('在参考范围内但标了异常');
    expect(evaluated[3].doubtReason).toContain('缺少单位');

    const crossPage = evaluateCrossPageEntityConsistency({
      dogName: '面包',
      pages: [
        { page: 1, patientName: '面包', date: '2026-12-01' },
        { page: 2, patientName: '年糕', date: '2026-11-28' },
      ],
    });
    expect(crossPage.some((w) => w.kind === 'patient_name_mismatch')).toBe(true);
    expect(crossPage.some((w) => w.kind === 'date_mismatch')).toBe(true);
  });

  it('零漏页：不设日期的纯化验页与样本异常备注完整保留', () => {
    const checkupDrafts = normalizeDrafts('CHECKUP_REPORT', {
      drafts: [
        {
          checkupDate: '',
          labValues: '生化\nALT 144 U/L (H)',
          notes: '样本存在异常：溶血+',
        },
      ],
    });
    expect(checkupDrafts).toHaveLength(1);
    expect(checkupDrafts[0].labItems[0]).toMatchObject({
      name: 'ALT',
      value: '144',
      flag: '偏高',
      abnormal: true,
    });
    expect(checkupDrafts[0].notes).toContain('溶血+');

    const medicalDrafts = normalizeDrafts('MEDICAL_RECORD', {
      drafts: [{ visitDate: '', labValues: '尿蛋白(PRO) 阴性' }],
    });
    expect(medicalDrafts).toHaveLength(1);
    expect(medicalDrafts[0].status).toBe('TREATING');
  });
});

describe('HealthReportExtractionService · 扫描件 PDF 转图 / 文本提取 / 前置失败不扣额度', () => {
  let service: HealthReportExtractionService;
  let quota: { assertWithinDailyLimit: jest.Mock };
  const originalFetch = global.fetch;

  beforeEach(async () => {
    process.env.HEALTH_REPORT_VISION = 'on';
    quota = {
      assertWithinDailyLimit: jest.fn().mockResolvedValue({
        limit: 500,
        used: 1,
        dateKey: '2026-12-11',
      }),
    };
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        HealthReportExtractionService,
        {
          provide: HEALTH_REPORT_OCR_PROVIDER,
          useValue: { recognizeImage: jest.fn() },
        },
        {
          provide: AgentProviderConfigService,
          useValue: {
            getEnabledDeepSeekRuntimeConfig: jest.fn().mockResolvedValue({
              provider: 'deepseek',
              baseUrl: 'https://api.deepseek.com',
              model: 'deepseek-v4-flash',
              apiKey: 'test-key',
              requestTimeoutMs: 5000,
            }),
            getConfiguredPurposeModel: jest.fn().mockResolvedValue(null),
          },
        },
        { provide: HealthExtractionQuotaService, useValue: quota },
      ],
    }).compile();
    service = module.get(HealthReportExtractionService);
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => {});
  });

  afterEach(() => {
    global.fetch = originalFetch;
  });

  it('扫描型/图片型 PDF 自动转高清图走视觉提取并保留医院名与化验项', async () => {
    const pdfBuf = await buildSamplePdfBuffer(''); // 无文字图形 PDF
    global.fetch = jest.fn().mockImplementation(async (url: string) => {
      if (url === 'https://cdn/scanned.pdf') {
        return {
          ok: true,
          arrayBuffer: async () => pdfBuf.buffer.slice(pdfBuf.byteOffset, pdfBuf.byteOffset + pdfBuf.byteLength),
        };
      }
      return {
        ok: true,
        json: async () => ({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  documentType: 'CHECKUP_REPORT',
                  drafts: [
                    {
                      checkupDate: '2026-12-10',
                      hospitalName: '瑞鹏宠物医院',
                      findings: '轻度胆红素升高',
                      labValues: '生化\nTBIL 18 umol/L (H)',
                    },
                  ],
                  warnings: [],
                }),
              },
            },
          ],
        }),
      };
    }) as unknown as typeof fetch;

    const result = await service.extractFromReport({
      imageUrl: 'https://cdn/scanned.pdf',
      documentType: 'AUTO',
    });

    expect(quota.assertWithinDailyLimit).toHaveBeenCalledTimes(1);
    expect(result.documentType).toBe('CHECKUP_REPORT');
    expect(result.drafts[0].hospitalName).toBe('瑞鹏宠物医院');
    expect(result.drafts[0].labItems[0].abnormal).toBe(true);
  });

  it('损坏文档前置失败不扣除每日防刷额度', async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer,
    }) as unknown as typeof fetch;

    await expect(
      service.extractFromReport({ imageUrl: 'https://cdn/bad.pdf' }),
    ).rejects.toThrow(/拍照上传/);

    expect(quota.assertWithinDailyLimit).not.toHaveBeenCalled();
  });

  it('微信沟通文字空输入不扣额度，有效文本拆解药名与复诊日', async () => {
    await expect(service.extractFromText({ text: '  ' })).rejects.toThrow(
      '粘贴医生回复',
    );
    expect(quota.assertWithinDailyLimit).not.toHaveBeenCalled();

    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        choices: [
          {
            message: {
              content: JSON.stringify({
                documentType: 'MEDICAL_RECORD',
                drafts: [
                  {
                    visitDate: '2026-12-10',
                    diagnosis: '急性胃炎',
                    medications: ['速诺', '奥美拉唑'],
                    followUpDate: '2026-12-17',
                  },
                ],
                warnings: [],
              }),
            },
          },
        ],
      }),
    }) as unknown as typeof fetch;

    const res = await service.extractFromText({
      text: '医生说急性胃炎，吃速诺和奥美拉唑，2026-12-17复诊',
    });
    expect(quota.assertWithinDailyLimit).toHaveBeenCalledTimes(1);
    expect(res.documentType).toBe('MEDICAL_RECORD');
    expect(res.drafts[0].followUpDate).toBe('2026-12-17');
    expect(res.drafts[0].medications).toEqual(['速诺', '奥美拉唑']);
  });
});
