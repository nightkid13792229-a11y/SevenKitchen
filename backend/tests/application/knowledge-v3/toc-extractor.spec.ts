import {
  cleanFallbackTitle,
  cleanTocTitle,
  extractDocumentToc,
  isNoiseTitle,
  maxEntriesForDocument,
  validateExtractedToc,
} from '../../../scripts/knowledge-v3/toc-extractor';

describe('knowledge v3 toc-extractor', () => {
  describe('title cleaning and denoising blacklist', () => {
    it('filters .pdf/.xml/.txt fake toc filenames and running headers', () => {
      expect(isNoiseTitle('d036114_1155.pdf')).toBe(true);
      expect(isNoiseTitle('SACN5_68.pdf')).toBe(true);
      expect(isNoiseTitle('Small Animal Clinical Nutrition 1156')).toBe(true);
      expect(isNoiseTitle('1157 Hepatobiliary Disease')).toBe(true);
      expect(isNoiseTitle('Chapter 68')).toBe(true);
      expect(isNoiseTitle('PMC6524396')).toBe(true);
      expect(isNoiseTitle('PU/PD/PP')).toBe(true);
      expect(isNoiseTitle('wsava.org')).toBe(true);
      expect(isNoiseTitle('AFFILIATIONS')).toBe(true);
      expect(isNoiseTitle('John Doe, DVM, PhD, DACVN')).toBe(true);
      expect(isNoiseTitle('“Food is medicine” — Hippocrates')).toBe(true);
      expect(isNoiseTitle('1. Smith J, Doe A. Hepatic disease in dogs (2015).')).toBe(true);
      expect(isNoiseTitle('a')).toBe(true);
    });

    it('keeps valid clinical section headings and cleans formatting artifacts', () => {
      expect(isNoiseTitle('CLINICAL IMPORTANCE')).toBe(false);
      expect(isNoiseTitle('Antioxidant Vitamins E and C')).toBe(false);
      expect(isNoiseTitle('Table 68-8. Key nutritional factors for hepatobiliary disease.')).toBe(false);
      expect(isNoiseTitle('前言')).toBe(false);

      expect(cleanTocTitle('NON-\u00adSURGICAL\tSTERILISATION')).toBe('NON-SURGICAL STERILISATION');
      expect(cleanTocTitle('Antioxidants:Vitamins E and C')).toBe('Antioxidants: Vitamins E and C');
      expect(cleanTocTitle('1.1. Definitions................................ 06')).toBe('1.1. Definitions');
      expect(cleanTocTitle('TABLE 4-3 Influence of Diet Type on Amylase Activity (U·g')).toBe(
        'TABLE 4-3 Influence of Diet Type on Amylase Activity',
      );
      expect(cleanFallbackTitle('GDC-Toothbrushing-Toolkit-1.pdf', 2)).toBe(
        'GDC Toothbrushing Toolkit 1',
      );
    });
  });

  describe('SACN5 chapter extraction', () => {
    it('replaces .pdf fake toc with clean L1/L2 sections and exact Table/Box page ranges', () => {
      const toc = extractDocumentToc({
        sourceId: 'sacn5-chapters-SACN5-68',
        collection: 'SACN5',
        title: 'SACN5_68.pdf',
        pageCount: 10,
        existingToc: Array.from({ length: 10 }, (_, idx) => ({
          title: `d036114_${1155 + idx}.pdf`,
          level: 1,
          pageFrom: idx + 1,
          pageTo: idx + 1,
        })),
        pages: [
          {
            pageNo: 1,
            text: [
              'Small Animal Clinical Nutrition',
              '1155',
              'Hepatobiliary Disease',
              'CLINICAL IMPORTANCE',
              'The liver plays a central role in digestion and nutrient metabolism in dogs and cats.',
            ].join('\n'),
          },
          {
            pageNo: 2,
            text: [
              'Hepatobiliary Disease',
              'PATIENT ASSESSMENT',
              'Clinical signs are listed in',
              'Table 68-2. Dehydration and lethargy are common signs in chronic liver disease.',
              'Table 68-2. Diseases of the liver and biliary tract commonly seen in dogs and cats.',
            ].join('\n'),
          },
          {
            pageNo: 3,
            text: [
              'Hepatobiliary Disease',
              'Box 68-1. Hepatic Encephalopathy.',
              'Ammonia metabolism is impaired in severe liver failure.',
            ].join('\n'),
          },
          {
            pageNo: 4,
            text: [
              'Hepatobiliary Disease',
              'Box 68-1 continued',
              'GLUTAMINE SYNTHESIS',
              'Glutamine synthesis acts as a backup scavenger pathway in perivenous hepatocytes.',
            ].join('\n'),
          },
          {
            pageNo: 5,
            text: [
              'Hepatobiliary Disease',
              'Key Nutritional Factors',
              'Energy',
              'Provision of adequate daily energy intake is the cornerstone of medical management.',
              'Protein and Amino Acids',
              'Protein deficiency may play a major role in the development of feline hepatic lipidosis.',
              'Table 68-8. Key nutritional factors for dogs and cats with hepatobiliary disease.',
            ].join('\n'),
          },
          {
            pageNo: 6,
            text: [
              'Hepatobiliary Disease',
              'Continuing discussion of protein requirements in chronic hepatitis and portosystemic shunts.',
            ].join('\n'),
          },
          {
            pageNo: 7,
            text: [
              'Hepatobiliary Disease',
              'Copper',
              'Dietary copper restriction is critical for dogs with copper-associated chronic hepatitis.',
              'Zinc',
              'Zinc blocks intestinal absorption of copper by inducing metallothionein synthesis.',
            ].join('\n'),
          },
          {
            pageNo: 8,
            text: [
              'Hepatobiliary Disease',
              'FEEDING PLAN',
              'The universal goals for dietary management of hepatobiliary disease include homeostasis.',
              'Energy',
              '(kcal/g)',
              'Protein',
              '(%)',
            ].join('\n'),
          },
          {
            pageNo: 9,
            text: [
              'Hepatobiliary Disease',
              'REASSESSMENT',
              'Patients with hepatobiliary disease should be reassessed frequently during treatment.',
              'REFERENCES',
              '1. Center SA. Chronic liver disease in dogs and cats (1996).',
            ].join('\n'),
          },
          {
            pageNo: 10,
            text: [
              'Hepatobiliary Disease',
              'CASE 68-1',
              'A five-year-old Bedlington terrier presented for lethargy and anorexia.',
              'Table 1. Laboratory data from a Bedlington terrier.',
            ].join('\n'),
          },
        ],
      });

      expect(validateExtractedToc(toc, 10, maxEntriesForDocument('SACN5', 10))).toEqual([]);
      const titles = toc.map((t) => t.title);

      // 无 .pdf 伪目录、无书眉、无 Box 内全大写子标、无表头假 Energy/Protein、无 CASE 内局部 Table 1
      expect(titles.every((t) => !t.endsWith('.pdf'))).toBe(true);
      expect(titles).not.toContain('Hepatobiliary Disease');
      expect(titles).not.toContain('GLUTAMINE SYNTHESIS');
      expect(titles.some((t) => t.startsWith('Table 1.'))).toBe(false);
      expect(titles.filter((t) => t === 'Energy')).toHaveLength(1);

      // 关键章节与精确页码范围
      const box1 = toc.find((t) => t.title.startsWith('Box 68-1'));
      expect(box1).toMatchObject({ level: 2, pageFrom: 3, pageTo: 4 });

      const table8 = toc.find((t) => t.title.startsWith('Table 68-8'));
      expect(table8).toMatchObject({ level: 2, pageFrom: 5, pageTo: 5 });

      const protein = toc.find((t) => t.title === 'Protein and Amino Acids');
      expect(protein).toMatchObject({ level: 2, pageFrom: 5, pageTo: 6 });

      const copper = toc.find((t) => t.title === 'Copper');
      expect(copper).toMatchObject({ level: 2, pageFrom: 7, pageTo: 7 });

      const knf = toc.find((t) => t.title === 'Key Nutritional Factors');
      expect(knf).toMatchObject({ level: 1, pageFrom: 5, pageTo: 7 });

      const table2 = toc.find((t) => t.title.startsWith('Table 68-2'));
      expect(table2?.title).toContain('Diseases of the liver and biliary tract');
    });
  });

  describe('ACVIM, IRIS, NRC and WSAVA extractors', () => {
    it('does not truncate ACVIM at in-table References column and joins two-line Table captions', () => {
      const toc = extractDocumentToc({
        sourceId: 'acvim-ACVIM-2019-犬慢性肝炎诊断与治疗',
        collection: 'ACVIM',
        title: 'ACVIM Chronic Hepatitis',
        pageCount: 10,
        pages: [
          { pageNo: 1, text: 'DEFINITION OF CHRONIC HEPATITIS\nChronic hepatitis is characterized by inflammation.' },
          {
            pageNo: 2,
            text: [
              'ETIOLOGY',
              'Table 2',
              'Factors implicated in the etiology of chronic hepatitis in dogs',
              'References',
              '1, 2, 3',
            ].join('\n'),
          },
          {
            pageNo: 5,
            text: [
              'TREATMENT',
              'Table 18',
              'Treatment of copper associated chronic hepatitis',
              'PU/PD/PP',
            ].join('\n'),
          },
          { pageNo: 9, text: 'REFERENCES\nPMC7114951\nPMC4895432' },
        ],
      });

      expect(validateExtractedToc(toc, 10, 30)).toEqual([]);
      expect(toc.map((t) => t.title)).toEqual([
        'DEFINITION OF CHRONIC HEPATITIS',
        'ETIOLOGY',
        'Table 2. Factors implicated in the etiology of chronic hepatitis in dogs',
        'TREATMENT',
        'Table 18. Treatment of copper associated chronic hepatitis',
        'REFERENCES',
      ]);
      expect(toc.find((t) => t.title.startsWith('Table 2'))).toMatchObject({
        pageFrom: 2,
        pageTo: 2,
      });
    });

    it('deduplicates NRC TABLE 15-* to the actual data table page and enforces cap <= 80', () => {
      const pages = [
        {
          pageNo: 14,
          text: 'Nutrient Requirements of Dogs and Cats\n1\nComparative Digestive Physiology of Dogs and Cats',
        },
        {
          pageNo: 679,
          text: 'Nutrient Requirements of Dogs and Cats\n15\nNutrient Requirements and Dietary Nutrient Concentrations',
        },
        {
          pageNo: 685,
          text: 'TABLE 15-5 Nutrient Requirements of Adult Dogs for Maintenance\na\nThe values for Amt/kg DM have been calculated.',
        },
        {
          pageNo: 695,
          text: 'Nutrient Requirements of Dogs and Cats\nTABLE 15-5 Nutrient Requirements of Adult Dogs for Maintenance\nNutrient\nMinimal Requirement\nRecommended Allowance',
        },
      ];
      const toc = extractDocumentToc({
        sourceId: 'nrc-NRC-2006-Nutrient-Requirements-Dogs-Cats',
        collection: 'NRC',
        title: 'NRC 2006',
        pageCount: 746,
        pages,
      });

      expect(validateExtractedToc(toc, 746, 80)).toEqual([]);
      const table15_5 = toc.find((t) => t.title.startsWith('TABLE 15-5'));
      expect(table15_5).toMatchObject({ pageFrom: 695, pageTo: 695 });
    });

    it('cleans WSAVA bookmarks, collapses deep levels, and enforces <= 60 cap', () => {
      const existingToc = [
        { title: 'WSAVA Guidelines', level: 1, pageFrom: 1, pageTo: 1 },
        { title: 'Table of contents', level: 2, pageFrom: 1, pageTo: 4 },
      ];
      for (let sec = 1; sec <= 8; sec += 1) {
        existingToc.push({
          title: `${sec}|SECTION ${sec}`,
          level: 2,
          pageFrom: sec * 10,
          pageTo: sec * 10,
        });
        for (let sub = 1; sub <= 10; sub += 1) {
          existingToc.push({
            title: `${sec}.${sub}|Non-\u00adsurgical topic ${sub}`,
            level: 3,
            pageFrom: sec * 10,
            pageTo: sec * 10,
          });
          existingToc.push({
            title: `${sec}.${sub}.1|Too deep`,
            level: 4,
            pageFrom: sec * 10,
            pageTo: sec * 10,
          });
        }
      }

      const toc = extractDocumentToc({
        sourceId: 'wsava-long',
        collection: 'WSAVA',
        title: 'WSAVA Long',
        pageCount: 100,
        pages: [{ pageNo: 1, text: '' }],
        existingToc,
      });

      expect(toc.length).toBeLessThanOrEqual(60);
      expect(validateExtractedToc(toc, 100, 60)).toEqual([]);
      expect(toc.every((t) => !t.title.includes('\u00ad') && !t.title.includes('|'))).toBe(true);
      expect(toc.some((t) => t.title.toLowerCase() === 'table of contents')).toBe(false);
    });

    it('extracts IRIS stages and subtopics without mid-sentence false Stage headings', () => {
      const toc = extractDocumentToc({
        sourceId: 'iris-dog',
        collection: 'IRIS',
        title: 'IRIS Dog Treatment',
        pageCount: 10,
        pages: [
          {
            pageNo: 2,
            text: [
              'Stage 1 canine patients:',
              'Proteinuria:',
              'Dogs in Stage 1 with UP/C > 0.5 should be investigated for disease processes.',
            ].join('\n'),
          },
          {
            pageNo: 6,
            text: [
              'Stage 2 Canine patients:',
              'Treatments for',
              'Stage 2 patients aimed at improving quality of life.',
              'Reduction of phosphate intake:',
              'Evidence suggests that chronic reduction of phosphate intake is beneficial.',
            ].join('\n'),
          },
          {
            pageNo: 9,
            text: ['Appendix 1', 'Adapted Blood Pressure Substaging'].join('\n'),
          },
        ],
      });

      expect(validateExtractedToc(toc, 10, 30)).toEqual([]);
      expect(toc.map((t) => t.title)).toEqual([
        'Stage 1 canine patients',
        'Proteinuria',
        'Stage 2 Canine patients',
        'Reduction of phosphate intake',
        'Appendix 1: Adapted Blood Pressure Substaging',
      ]);
    });
  });

  describe('validateExtractedToc invariants', () => {
    it('flags out-of-bounds pages, .pdf remnants, running headers, and cap overflow', () => {
      const errors = validateExtractedToc(
        [
          {
            id: 'x-toc-1',
            sourceId: 'x',
            title: 'd036114_1155.pdf',
            level: 1,
            pageFrom: 1,
            pageTo: 99,
            orderIndex: 1,
          },
          {
            id: 'x-toc-2',
            sourceId: 'x',
            title: 'Small Animal Clinical Nutrition 1156',
            level: 1,
            pageFrom: 5,
            pageTo: 3,
            orderIndex: 2,
          },
        ],
        10,
        1,
      );

      expect(errors.some((e) => e.includes('超出上限'))).toBe(true);
      expect(errors.some((e) => e.includes('页码越界'))).toBe(true);
      expect(errors.some((e) => e.includes('残留文件名伪目录'))).toBe(true);
      expect(errors.some((e) => e.includes('残留书眉噪声'))).toBe(true);
    });
  });
});
