import { buildDogDesignInsight } from '../../../src/domain/recipe-designer/dog-design-insight';

/**
 * 设计器看得到「最近一次就诊 / 体检」（2026-10-21）
 *
 * 设计面板只需要一个健康参照点：最近一次就诊与最近一次体检。
 * 全量记录列表既没人看，也容易把化验原始数值带出去 ——
 * 所以这里只输出最新一条的结论字段，日期统一 ISO。
 */
describe('DogDesignInsight · 最近就诊与体检', () => {
  const baseDog = { id: 'dog-1', name: '面包', currentWeightKg: 15 };

  const build = (
    overrides: Partial<Parameters<typeof buildDogDesignInsight>[0]> = {},
  ) =>
    buildDogDesignInsight({
      dog: baseDog,
      seriesList: [],
      orderItems: [],
      lifeStageLabel: '成犬期',
      ...overrides,
    });

  it('多条就诊记录时只取最近一次，日期返回 ISO', () => {
    const insight = build({
      medicalRecords: [
        {
          visitDate: '2026-03-10T00:00:00.000Z',
          diagnosis: '肠胃炎',
          status: 'RECOVERED',
          chiefComplaint: '呕吐',
        },
        {
          visitDate: '2026-08-02T00:00:00.000Z',
          diagnosis: '胰腺炎',
          status: 'TREATING',
          chiefComplaint: '腹痛',
          exams: '血常规 / 腹部B超',
        },
        {
          visitDate: '2026-05-01T00:00:00.000Z',
          diagnosis: '皮肤病',
          status: 'TREATING',
        },
      ],
    });

    expect(insight.latestMedicalRecord).toEqual({
      visitDate: '2026-08-02T00:00:00.000Z',
      diagnosis: '胰腺炎',
      status: 'TREATING',
      chiefComplaint: '腹痛',
      exams: '血常规 / 腹部B超',
      attachments: [],
    });
    // 按日期倒序返回近 5 条时间线
    expect(insight.medicalRecords?.length).toBeLessThanOrEqual(5);
    expect(insight.medicalRecords?.[0]?.visitDate).toBe('2026-08-02T00:00:00.000Z');
  });

  it('多条体检记录时只取最近一次，日期返回 ISO', () => {
    const insight = build({
      checkupRecords: [
        {
          checkupDate: '2025-12-01T00:00:00.000Z',
          checkupType: '年度体检',
          findings: '未见明显异常',
        },
        {
          checkupDate: '2026-07-15T00:00:00.000Z',
          checkupType: '术前检查',
          findings: '轻度贫血',
        },
      ],
    });

    expect(insight.latestCheckupRecord).toEqual({
      checkupDate: '2026-07-15T00:00:00.000Z',
      checkupType: '术前检查',
      findings: '轻度贫血',
      attachments: [],
    });
    expect(insight.checkupRecords?.length).toBeLessThanOrEqual(5);
    expect(insight.checkupRecords?.[0]?.checkupDate).toBe('2026-07-15T00:00:00.000Z');
  });

  it('没有就诊 / 体检记录时两者都是 null', () => {
    const empty = build();
    expect(empty.latestMedicalRecord).toBeNull();
    expect(empty.latestCheckupRecord).toBeNull();

    const emptyArrays = build({ medicalRecords: [], checkupRecords: [] });
    expect(emptyArrays.latestMedicalRecord).toBeNull();
    expect(emptyArrays.latestCheckupRecord).toBeNull();
  });

  it('不暴露原始大段化验文本或体征字段，但保留体检建议（recommendations）与异常指标摘要', () => {
    const insight = build({
      medicalRecords: [
        {
          visitDate: '2026-08-02T00:00:00.000Z',
          diagnosis: '胰腺炎',
          status: 'TREATING',
          chiefComplaint: '腹痛',
          exams: '血常规',
          labValues: 'CREA 2.1 mg/dL\nALT 180 U/L（偏高）',
          notes: '样本存在异常：严重脂血',
          vitals: '体温 39.1℃',
        } as any,
      ],
      checkupRecords: [
        {
          checkupDate: '2026-07-15T00:00:00.000Z',
          checkupType: '年度体检',
          findings: '轻度贫血',
          labValues: 'ALB 20 g/L（偏低）',
          recommendations: '三个月后复查，低脂饮食',
        } as any,
      ],
    });

    expect(insight.latestMedicalRecord).not.toHaveProperty('labValues');
    expect(insight.latestMedicalRecord).not.toHaveProperty('vitals');
    expect(insight.latestMedicalRecord?.abnormalLabSummary).toContain('ALT');
    expect(insight.latestMedicalRecord?.notes).toContain('严重脂血');

    expect(insight.latestCheckupRecord).not.toHaveProperty('labValues');
    expect(insight.latestCheckupRecord?.recommendations).toBe(
      '三个月后复查，低脂饮食',
    );
    expect(insight.latestCheckupRecord?.abnormalLabSummary).toContain('ALB');
  });

  it('可选结论字段为空时不输出空字符串', () => {
    const insight = build({
      medicalRecords: [
        {
          visitDate: '2026-08-02T00:00:00.000Z',
          diagnosis: '胰腺炎',
          status: 'TREATING',
          chiefComplaint: '',
          exams: null,
        },
      ],
      checkupRecords: [
        {
          checkupDate: '2026-07-15T00:00:00.000Z',
          checkupType: '年度体检',
          findings: null,
        },
      ],
    });

    expect(insight.latestMedicalRecord).not.toHaveProperty('chiefComplaint');
    expect(insight.latestMedicalRecord).not.toHaveProperty('exams');
    expect(insight.latestCheckupRecord).not.toHaveProperty('findings');
  });

  it('只带最新一条记录的附件，并保留原始 key / URL（签名交给服务层）', () => {
    const insight = build({
      medicalRecords: [
        {
          visitDate: '2026-03-10T00:00:00.000Z',
          diagnosis: '肠胃炎',
          status: 'RECOVERED',
          attachments: ['medical-record/old-report.jpg'],
        },
        {
          visitDate: '2026-08-02T00:00:00.000Z',
          diagnosis: '胰腺炎',
          status: 'TREATING',
          attachments: [
            'medical-record/report-a.jpg',
            ' https://cdn.example.com/medical-record/report-b.pdf ',
            '',
            null,
          ] as any,
        },
      ],
      checkupRecords: [
        {
          checkupDate: '2025-12-01T00:00:00.000Z',
          checkupType: '年度体检',
          attachments: ['checkup-record/old-report.jpg'],
        },
        {
          checkupDate: '2026-07-15T00:00:00.000Z',
          checkupType: '术前检查',
          attachments: ['checkup-record/annual-report.jpg'],
        },
      ],
    });

    expect(insight.latestMedicalRecord?.attachments).toEqual([
      'medical-record/report-a.jpg',
      'https://cdn.example.com/medical-record/report-b.pdf',
    ]);
    expect(insight.latestCheckupRecord?.attachments).toEqual([
      'checkup-record/annual-report.jpg',
    ]);
    // 旧记录的附件不能混进来
    expect(JSON.stringify(insight.latestMedicalRecord)).not.toContain(
      'old-report',
    );
    expect(JSON.stringify(insight.latestCheckupRecord)).not.toContain(
      'old-report',
    );
  });

  it('记录没有附件时返回空数组（前端可直接 .length / map）', () => {
    const insight = build({
      medicalRecords: [
        {
          visitDate: '2026-08-02T00:00:00.000Z',
          diagnosis: '胰腺炎',
          status: 'TREATING',
        },
      ],
      checkupRecords: [
        {
          checkupDate: '2026-07-15T00:00:00.000Z',
          checkupType: '年度体检',
        },
      ],
    });

    expect(insight.latestMedicalRecord?.attachments).toEqual([]);
    expect(insight.latestCheckupRecord?.attachments).toEqual([]);
  });

  it('过滤定制下单占位病历，避免遮盖真实就诊记录，同时保留定制单说明', () => {
    const insight = build({
      medicalRecords: [
        {
          visitDate: '2026-08-01T00:00:00.000Z',
          diagnosis: '皮肤过敏',
          status: 'TREATING',
          chiefComplaint: '全身瘙痒',
        },
        {
          visitDate: '2026-09-10T00:00:00.000Z',
          diagnosis: '既往胆囊炎',
          status: 'CHRONIC',
          chiefComplaint: '定制食谱时提供',
        },
      ],
      customRecipeOrder: {
        medicalConditions: '既往胆囊炎，需要低脂',
      } as any,
    });

    expect(insight.latestMedicalRecord?.diagnosis).toBe('皮肤过敏');
    expect(insight.medicalRecords).toHaveLength(1);
    expect(insight.customRecipeOrder?.medicalConditions).toContain('胆囊炎');
  });
});
