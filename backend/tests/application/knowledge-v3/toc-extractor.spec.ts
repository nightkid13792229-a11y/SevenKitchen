import {
  cleanFallbackTitle,
  cleanTocTitle,
  extractDocumentToc,
  isNoiseTitle,
  maxEntriesForDocument,
  validateExtractedToc,
} from '../../../scripts/knowledge-v3/toc-extractor';
import { buildImportRowsWithExtractedToc } from '../../../scripts/knowledge-v3/import-page-layer';
import type { PageLayerFile } from '../../../src/application/knowledge-v3/page-layer.mapper';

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

    it('rejects non-integer page numbers or levels', () => {
      const errors = validateExtractedToc(
        [
          {
            id: 'x-toc-1',
            sourceId: 'x',
            title: 'Valid Heading',
            level: 1.5,
            pageFrom: 1.2,
            pageTo: 2,
            orderIndex: 1,
          },
        ],
        5,
        30,
      );
      expect(errors.some((e) => e.includes('必须为整数'))).toBe(true);
    });
  });

  describe('review regression guards (Must Fix #1-#4 & Should Fix #5)', () => {
    it('filters image filenames, affiliations, running headers, figures, URLs, underscores, unpaired parens, and unit headers without false positives', () => {
      // Must be rejected
      expect(isNoiseTitle('Muscle condition score chart-01.jpg')).toBe(true);
      expect(isNoiseTitle('diagram.png')).toBe(true);
      expect(isNoiseTitle('Abbey Veterinary Services/NationWide Laboraties')).toBe(true);
      expect(isNoiseTitle('Featured Contributor: Vicky Ograin, MBA, RVT, VTS (Nutrition)')).toBe(true);
      expect(isNoiseTitle('管理指南13')).toBe(true);
      expect(isNoiseTitle('FIGURE 1')).toBe(true);
      expect(isNoiseTitle('Figure 3')).toBe(true);
      expect(isNoiseTitle('图1 母犬绝育手术的离断部位')).toBe(true);
      expect(isNoiseTitle('Health_Information.aspx')).toBe(true);
      expect(isNoiseTitle('ProductCategory.aspx?ID¼132')).toBe(true);
      expect(isNoiseTitle('Describe:____________________________________________')).toBe(true);
      expect(isNoiseTitle('Hagedorn, Humulin N, Lilly or Novulin N, Novo Nordisk)')).toBe(true);
      expect(isNoiseTitle('Diagnosed, Known Trauma)')).toBe(true);
      expect(isNoiseTitle('DAY (G)')).toBe(true);

      // Must NOT be false-positived
      expect(isNoiseTitle('Chapter 10: Special Considerations for Laboratory Animals')).toBe(false);
      expect(isNoiseTitle('SPECIFIC LABORATORY CRITERIA')).toBe(false);
      expect(isNoiseTitle('Laboratory and Other Diagnostic Testing')).toBe(false);
      expect(isNoiseTitle('Fecal S100A12')).toBe(false);
      expect(isNoiseTitle('关于《中华人民共和国动物防疫法（修订草案)》的说明')).toBe(false);

      // Clean trailing unclosed paren/bracket fragments
      expect(
        cleanTocTitle('Table 3. General treatment approaches to intestinal dysbiosis in dogs with CIE [data from ('),
      ).toBe('Table 3. General treatment approaches to intestinal dysbiosis in dogs with CIE');
      expect(cleanTocTitle('5 Parasitic disease (')).toBe('5 Parasitic disease');
      expect(cleanFallbackTitle('Muscle condition score chart-01.jpg', 1)).toBe(
        'Muscle condition score chart 01',
      );
    });

    it('extracts uppercase KEY/OTHER NUTRITIONAL FACTORS nutrient L2s in SACN5 urolithiasis chapters and filters chemical formulas and conjunction fragments', () => {
      const toc = extractDocumentToc({
        sourceId: 'sacn5-chapters-SACN5-40',
        collection: 'SACN5',
        title: 'SACN5_40.pdf',
        pageCount: 4,
        pages: [
          {
            pageNo: 1,
            text: [
              'OVERVIEW',
              'Calcium oxalate urolithiasis is one of the most common uroliths in dogs.',
              'C5H4N4O2',
              'Xanthine is a purine metabolite with very low solubility in canine urine.',
              'AND POTENTIAL',
              'Additional potential risk factors include hypercalciuria and dietary acidifiers.',
            ].join('\n'),
          },
          {
            pageNo: 2,
            text: [
              'KEY NUTRITIONAL FACTORS',
              'The key nutritional factors for prevention of calcium oxalate uroliths are listed below.',
              'Water',
              'Dogs consuming dry commercial foods may be at increased risk for calcium oxalate formation.',
              'Table 40-5. Key nutritional factors for foods for prevention of calcium oxalate uroliths.',
              'Restrict dietary calcium to 0.4 to 0.7% DM (DM)',
              'Phosphorus',
              'Avoid phosphorus deficiency and maintain a normal Ca:P ratio in dogs.',
            ].join('\n'),
          },
          {
            pageNo: 3,
            text: [
              'Calcium and Oxalic Acid',
              'Reduction of dietary calcium appears to be a prudent recommendation for hypercalciuric dogs.',
              'Phosphorus',
              'Studies of dogs and people indicate phosphorus restriction may increase calcitriol synthesis.',
              'OTHER NUTRITIONAL FACTORS',
              'Pyridoxine (Vitamin B6)',
              'A deficiency of pyridoxine should be avoided because it promotes endogenous oxalate synthesis.',
            ].join('\n'),
          },
          {
            pageNo: 4,
            text: [
              'FEEDING PLAN',
              'Select a therapeutic food that reduces urinary supersaturation with calcium oxalate.',
            ].join('\n'),
          },
        ],
      });

      const titles = toc.map((t) => t.title);
      expect(titles).not.toContain('C5H4N4O2');
      expect(titles).not.toContain('AND POTENTIAL');
      expect(titles).toContain('KEY NUTRITIONAL FACTORS');
      expect(titles).toContain('Water');
      expect(titles).toContain('Calcium and Oxalic Acid');
      expect(titles).toContain('OTHER NUTRITIONAL FACTORS');
      expect(titles).toContain('Pyridoxine (Vitamin B6)');
      // Table 40-5 内部以 (DM) 结尾的伪 Phosphorus 行不误抽，仅保留正文 p3 的 Phosphorus
      const phosEntries = toc.filter((t) => t.title === 'Phosphorus');
      expect(phosEntries).toHaveLength(1);
      expect(phosEntries[0].pageFrom).toBe(3);
    });

    it('qualifies repeated REQUIREMENTS headings in SACN5-6 with parent nutrient heading', () => {
      const toc = extractDocumentToc({
        sourceId: 'sacn5-chapters-SACN5-6',
        collection: 'SACN5',
        title: 'SACN5_6.pdf',
        pageCount: 3,
        pages: [
          {
            pageNo: 1,
            text: [
              'Fat-Soluble Vitamins',
              'Vitamin A',
              'Vitamin A is a general term describing a group of fat-soluble retinoid compounds.',
              'REQUIREMENTS',
              'The AAFCO recommended allowance for vitamin A is 5,000 IU per kg dry matter.',
            ].join('\n'),
          },
          {
            pageNo: 2,
            text: [
              'Vitamin D',
              'Two important forms of vitamin D are cholecalciferol and ergocalciferol in pets.',
              'REQUIREMENTS',
              'The AAFCO dietary allowance for vitamin D is 500 IU per kg dry matter.',
            ].join('\n'),
          },
        ],
      });

      expect(toc.map((t) => t.title)).toEqual([
        'Vitamin A: REQUIREMENTS',
        'Vitamin D: REQUIREMENTS',
      ]);
    });

    it('closes parent-child pageTo ranges with zero inversions and computes NRC wide table multi-page spans and inline ordering', () => {
      const nrcToc = extractDocumentToc({
        sourceId: 'nrc-NRC-2006-Nutrient-Requirements-Dogs-Cats',
        collection: 'NRC',
        title: 'NRC 2006',
        pageCount: 706,
        pages: [
          {
            pageNo: 161,
            text: 'Nutrient Requirements of Dogs and Cats\n5\nFat and Fatty Acids',
          },
          {
            pageNo: 222,
            text: [
              'Nutrient Requirements of Dogs and Cats',
              'TABLE 5-1 List of Abbreviations of Selected Fatty Acids',
              'Fatty Acid Abbreviation',
              'Nutrient Requirements of Dogs and Cats',
              '6',
              'Protein and Amino Acids',
              'BASIC CONCEPTS',
            ].join('\n'),
          },
          {
            pageNo: 679,
            text: 'Nutrient Requirements of Dogs and Cats\n15\nNutrient Requirements and Dietary Nutrient Concentrations',
          },
          {
            pageNo: 693,
            text: 'Nutrient Requirements of Dogs and Cats\nTABLE 15-3 Nutrient Requirements for Growth of Puppies\nNutrient\nMinimal Requirement',
          },
          {
            pageNo: 694,
            text: '1,044\n11.0\n2.75\nk\n1 ug cholecalciferol = 40 IU vitamin D3',
          },
          {
            pageNo: 703,
            text: 'Nutrient Requirements of Dogs and Cats\nTABLE 15-14 Nutrient Requirements of Queens\nNutrient\nMinimal Requirement',
          },
          {
            pageNo: 704,
            text: '5.6\n1.0\n600\n150\nm\nCats have a metabolic requirement for vitamin K.',
          },
          {
            pageNo: 705,
            text: [
              '. The vitamin K allowance is expressed as menadione.',
              'n',
              'For normal diets adequate biotin is provided by microbial synthesis.',
              'Nutrient Requirements of Dogs and Cats',
              'Contents',
              'OVERVIEW',
            ].join('\n'),
          },
        ],
      });

      const ch5Idx = nrcToc.findIndex((e) => e.title.startsWith('Chapter 5:'));
      const t51Idx = nrcToc.findIndex((e) => e.title.startsWith('TABLE 5-1'));
      const ch6Idx = nrcToc.findIndex((e) => e.title.startsWith('Chapter 6:'));
      expect(ch5Idx).toBeGreaterThanOrEqual(0);
      expect(t51Idx).toBeGreaterThan(ch5Idx);
      expect(t51Idx).toBeLessThan(ch6Idx);
      // 父子闭合：Chapter 5.pageTo 覆盖其子表 TABLE 5-1 (p222)
      expect(nrcToc[ch5Idx].pageTo).toBeGreaterThanOrEqual(nrcToc[t51Idx].pageTo);

      const t153 = nrcToc.find((e) => e.title.startsWith('TABLE 15-3'));
      const t1514 = nrcToc.find((e) => e.title.startsWith('TABLE 15-14'));
      expect(t153).toMatchObject({ pageFrom: 693, pageTo: 694 });
      expect(t1514).toMatchObject({ pageFrom: 703, pageTo: 705 });
    });

    it('rejects ACVIM inline citation Table refs, IRIS Grade prose lines, AAHA FIGURE noise, and Chinese numbered clauses', () => {
      // ACVIM inline citation "(\nTable 1\n). Future studies..."
      const acvimToc = extractDocumentToc({
        sourceId: 'acvim-2022',
        collection: 'ACVIM',
        title: 'ACVIM 2022',
        pageCount: 5,
        pages: [
          {
            pageNo: 1,
            text: [
              'INTRODUCTION',
              'Chronic enteropathy is common in dogs.',
              'FIGURE 1',
              'See summary in (',
              'Table 1',
              '). Future studies are required to confirm correlation.',
              'Table 1',
              'Simple endoscopic score for canine chronic enteropathy [modified from (',
            ].join('\n'),
          },
        ],
      });
      expect(acvimToc.some((t) => t.title.includes('FIGURE'))).toBe(false);
      expect(acvimToc.some((t) => t.title.includes('). Future'))).toBe(false);
      expect(acvimToc.find((t) => t.title.startsWith('Table 1'))?.title).toBe(
        'Table 1. Simple endoscopic score for canine chronic enteropathy',
      );

      // IRIS Grade tightening
      const irisToc = extractDocumentToc({
        sourceId: 'iris-aki',
        collection: 'IRIS',
        title: 'IRIS AKI',
        pageCount: 5,
        pages: [
          {
            pageNo: 4,
            text: ['Grade I', 'Grade IV or V, may die within 5 to 10 days', 'Each grade of AKI is further subgraded as:'].join('\n'),
          },
        ],
      });
      expect(irisToc.map((t) => t.title)).toEqual(['Grade I']);

      // AAHA prioritizes TABLE over Title Case headings and filters FIGURE
      const aahaPages = Array.from({ length: 12 }, (_, idx) => ({
        pageNo: idx + 1,
        text:
          idx === 0
            ? 'ABSTRACT\nOverview of canine nutrition guidelines.'
            : [
                `FIGURE ${idx}`,
                `General Topic One Page ${idx}`,
                'This paragraph provides general background discussion for veterinary teams.',
                `General Topic Two Page ${idx}`,
                'Another paragraph explaining clinical workflow in detail for veterinary teams.',
                `General Topic Three Page ${idx}`,
                'Further commentary about client communication strategies in companion animals.',
                idx <= 3 ? `TABLE ${idx} Core Nutritional Assessment Protocol` : '',
              ]
                .filter(Boolean)
                .join('\n'),
      }));
      const aahaToc = extractDocumentToc({
        sourceId: 'aaha-test',
        collection: 'AAHA',
        title: 'AAHA Test',
        pageCount: 12,
        pages: aahaPages,
      });
      expect(aahaToc.some((t) => /^FIGURE/i.test(t.title))).toBe(false);
      expect(aahaToc.filter((t) => /^TABLE\s+\d/i.test(t.title))).toHaveLength(3);

      // Chinese unit \b fix + long clause rejection + single References fallback
      const cnToc = extractDocumentToc({
        sourceId: 'cn-reg',
        collection: 'CN-REGULATION',
        title: '狂犬病防治技术规范',
        pageCount: 4,
        pages: [
          {
            pageNo: 1,
            text: [
              '1 适用范围',
              '本规范规定了狂犬病诊断、疫情报告、疫情处理及预防控制的技术要求。',
              '10 岁前发病率较高',
              '该数据表明幼年犬只的感染风险明显高于成年犬只群体。',
              '4.1 发现疑似狂犬病动物后，畜主应立即隔离疑似患畜，限制其移动',
              '并立即向当地动物疫病预防控制机构报告以便进一步处置。',
              '4.7 封锁的解除',
              '疫区内所有病畜扑杀并完成终末消毒后方可解除封锁措施。',
            ].join('\n'),
          },
        ],
      });
      expect(cnToc.map((t) => t.title)).toEqual(['1 适用范围', '4.7 封锁的解除']);

      // Single References entry falls back to clean title / first-page main heading
      const refOnlyToc = extractDocumentToc({
        sourceId: 'wsava-treats',
        collection: 'WSAVA',
        title: 'Guide-to-Treats-Dogs-2025.pdf',
        pageCount: 4,
        pages: [
          { pageNo: 1, text: 'What are treats?\nSnacks given to dogs.' },
          { pageNo: 3, text: 'References\n1. Smith et al (2020).' },
        ],
      });
      expect(refOnlyToc).toEqual([
        expect.objectContaining({
          title: 'Guide to Treats Dogs 2025',
          level: 1,
          pageFrom: 1,
          pageTo: 4,
        }),
      ]);
    });

    it('marks Table/Box bookmarks as callouts in cleanExistingBookmarks', () => {
      const toc = extractDocumentToc({
        sourceId: 'wsava-bm',
        collection: 'WSAVA',
        title: 'WSAVA Bookmarks',
        pageCount: 20,
        pages: [{ pageNo: 1, text: '' }],
        existingToc: [
          { title: '1 Introduction', level: 1, pageFrom: 1, pageTo: 1 },
          { title: 'Table 1 Core vaccination schedule', level: 2, pageFrom: 4, pageTo: 4 },
          { title: '2 Core Vaccines', level: 1, pageFrom: 12, pageTo: 12 },
        ],
      });
      expect(toc.find((t) => t.title.startsWith('Table 1'))).toMatchObject({
        level: 2,
        pageFrom: 4,
        pageTo: 4,
      });
    });

    it('import-page-layer guard regenerates kb_toc via TS single source of truth so re-import never regresses', () => {
      const stalePythonFile: PageLayerFile = {
        source: {
          id: 'sacn5-chapters-SACN5-68',
          collection: 'SACN5',
          title: 'SACN5_68.pdf',
          checksum: 'a'.repeat(64),
          archivePath: 'sacn5/chapters/SACN5_68.pdf',
          pageCount: 2,
          hasTextLayer: true,
        },
        pages: [
          {
            pageNo: 1,
            text: [
              'Key Nutritional Factors',
              'Copper',
              'Dietary copper restriction is essential in canine copper-associated chronic hepatitis.',
            ].join('\n'),
            blocks: [],
          },
          {
            pageNo: 2,
            text: [
              'FEEDING PLAN',
              'Choose a therapeutic hepatic food with restricted copper and adequate zinc.',
            ].join('\n'),
            blocks: [],
          },
        ],
        // 模拟旧 Python 产物中残留的 .pdf 伪目录
        toc: [
          { id: 'sacn5-chapters-SACN5-68-toc-1', title: 'd036114_1155.pdf', level: 1, pageFrom: 1, pageTo: 1, orderIndex: 1 },
          { id: 'sacn5-chapters-SACN5-68-toc-2', title: 'd036114_1156.pdf', level: 1, pageFrom: 2, pageTo: 2, orderIndex: 2 },
        ],
      };

      const rows = buildImportRowsWithExtractedToc(stalePythonFile);
      expect(rows.toc.every((t) => !t.title.endsWith('.pdf'))).toBe(true);
      expect(rows.toc.map((t) => t.title)).toEqual([
        'Key Nutritional Factors',
        'Copper',
        'FEEDING PLAN',
      ]);
    });
  });
});
