import { readdirSync, readFileSync } from 'fs';
import * as path from 'path';
import {
  loadKnowledgeTopicMap,
  matchKnowledgeTopicRows,
  resetKnowledgeTopicMapCacheForTests,
  resolveTopicDocumentId,
} from '../../../src/application/knowledge-v3/knowledge-topic-map';

describe('knowledge-topic-map routing & authoritative consensus coverage', () => {
  beforeEach(() => {
    resetKnowledgeTopicMapCacheForTests();
  });

  it('routes cardiac valve queries to ACVIM 2019 MMVD consensus without false-matching 疾控中心/狂犬病 docs', () => {
    const rows = loadKnowledgeTopicMap();
    const matched = matchKnowledgeTopicRows(rows, '心脏 瓣膜 钠');

    const paths = matched.map((r) => r.relativePath);
    expect(paths).toContain('acvim/ACVIM-2019-犬MMVD-诊断与治疗共识全文.xml');
    expect(
      paths.some((p) => p.includes('狂犬病防治技术规范-中国动物疫病预防控制中心')),
    ).toBe(false);
    expect(
      paths.some((p) => p.includes('WSAVA-Vaccination-guidelines-2024')),
    ).toBe(false);
  });

  it('routes bladder stone queries to ACVIM 2016 urolith consensus without false-matching diabetes via single-char 尿', () => {
    const rows = loadKnowledgeTopicMap();
    const matched = matchKnowledgeTopicRows(rows, '膀胱 结石');

    const paths = matched.map((r) => r.relativePath);
    expect(paths).toContain('acvim/ACVIM-2016-犬猫尿石症治疗与预防共识.xml');
    expect(matched.some((r) => r.tag === 'diabetes')).toBe(false);
  });

  it('includes in-library authoritative guidelines for senior care, diabetes, skin micronutrients, cardiorenal, and toxic foods', () => {
    const rows = loadKnowledgeTopicMap();
    const allPaths = new Set(rows.map((r) => r.relativePath));

    expect(allPaths.has('aaha/AAHA-2023-Senior-Care-Guidelines.pdf')).toBe(true);
    expect(allPaths.has('aaha/AAHA-2018-Diabetes-Management-Guidelines.pdf')).toBe(true);
    expect(allPaths.has('aaha/AAHA-2022-Pain-Management-Guidelines.pdf')).toBe(true);
    expect(allPaths.has('acvim/ACVIM-2015-心血管-肾脏轴疾病.xml')).toBe(true);
    expect(allPaths.has('merck/皮肤病维生素与矿物质.txt')).toBe(true);
    expect(allPaths.has('aspca/ASPCA-people-foods-to-avoid.txt')).toBe(true);
  });

  it('resolves newly added consensus routes against real source-layer metadata', () => {
    const sourceLayerDir = path.resolve(
      __dirname,
      '../../../../docs/knowledge-base/source-layer',
    );
    const sources = readdirSync(sourceLayerDir)
      .filter((fn) => fn.endsWith('.json') && !fn.startsWith('_'))
      .map((fn) => {
        const raw = JSON.parse(
          readFileSync(path.join(sourceLayerDir, fn), 'utf8'),
        );
        return {
          id: String(raw.docId ?? ''),
          title: String(raw.title ?? ''),
          archivePath: String(raw.path ?? ''),
        };
      });

    const rows = loadKnowledgeTopicMap();
    const mmvdRow = rows.find(
      (r) => r.relativePath === 'acvim/ACVIM-2019-犬MMVD-诊断与治疗共识全文.xml',
    );
    expect(mmvdRow).toBeDefined();
    expect(resolveTopicDocumentId(mmvdRow!, sources)).toBe(
      'acvim-ACVIM-2019-犬MMVD-诊断与治疗共识全文',
    );
  });
});
