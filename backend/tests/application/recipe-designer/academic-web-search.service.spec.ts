import {
  AcademicWebSearchService,
  isAllowedAcademicHost,
} from '../../../src/application/recipe-designer/agent/academic-web-search.service';

describe('AcademicWebSearchService', () => {
  it('validates academic allowlist and blocks marketing/self-media/private hosts', () => {
    expect(isAllowedAcademicHost('pubmed.ncbi.nlm.nih.gov')).toBe(true);
    expect(isAllowedAcademicHost('merckvetmanual.com')).toBe(true);
    expect(isAllowedAcademicHost('www.msdvetmanual.com')).toBe(true);
    expect(isAllowedAcademicHost('vetnutrition.tufts.edu')).toBe(true);
    expect(isAllowedAcademicHost('journals.plos.org')).toBe(true);
    expect(isAllowedAcademicHost('europepmc.org')).toBe(true);
    expect(isAllowedAcademicHost('doi.org')).toBe(true);
    expect(isAllowedAcademicHost('vet.osu.edu')).toBe(true);
    expect(isAllowedAcademicHost('www.rvc.ac.uk')).toBe(true);
    expect(isAllowedAcademicHost('vet.sydney.edu.au')).toBe(true);

    expect(isAllowedAcademicHost('www.zhihu.com')).toBe(false);
    expect(isAllowedAcademicHost('www.xiaohongshu.com')).toBe(false);
    expect(isAllowedAcademicHost('mp.weixin.qq.com')).toBe(false);
    expect(isAllowedAcademicHost('www.royalcanin.com')).toBe(false);
    expect(isAllowedAcademicHost('127.0.0.1')).toBe(false);
    expect(isAllowedAcademicHost('localhost')).toBe(false);
  });

  it('keeps authoritative veterinary/academic domains and filters out marketing/self-media domains', async () => {
    const webSearch = {
      search: jest.fn().mockResolvedValue({
        query: 'canine epiphora porphyrin nutrition',
        results: [
          {
            title: 'Canine epiphora and tear staining review',
            url: 'https://pubmed.ncbi.nlm.nih.gov/12345678/',
            summary: 'Peer-reviewed review on porphyrin tear staining in dogs.',
          },
          {
            title: '泪痕怎么调理？小红书攻略',
            url: 'https://www.xiaohongshu.com/explore/abc',
            summary: '种草软文',
          },
          {
            title: '狗泪痕吃什么狗粮好 - 知乎',
            url: 'https://www.zhihu.com/question/123',
            summary: '社区讨论',
          },
          {
            title: 'Epiphora - Merck Veterinary Manual',
            url: 'https://www.merckvetmanual.com/eye-diseases/epiphora',
            summary: 'Clinical veterinary manual reference.',
          },
          {
            title: 'Brand Tear Stain Guide',
            url: 'https://www.royalcanin.com/us/dogs/tear-stains',
            summary: 'Commercial pet food blog',
          },
        ],
      }),
    };

    const service = new AcademicWebSearchService(undefined, webSearch as any);
    const result = await service.search({
      query: 'canine epiphora porphyrin nutrition',
    });

    expect(result.results.map((r) => r.host)).toEqual([
      'pubmed.ncbi.nlm.nih.gov',
      'www.merckvetmanual.com',
    ]);
    expect(result.filteredOutCount).toBe(3);
  });

  it('rejects reading non-academic or private-network URLs', async () => {
    const service = new AcademicWebSearchService(undefined);
    await expect(
      service.read({ url: 'https://www.zhihu.com/question/123' }),
    ).rejects.toThrow(/非可信学术来源/);
    await expect(
      service.read({ url: 'http://127.0.0.1:3011/secret' }),
    ).rejects.toThrow(/不允许访问/);
    await expect(
      service.read({ url: 'http://192.168.1.10/admin' }),
    ).rejects.toThrow(/不允许访问/);
  });

  it('reads and truncates allowed academic URLs safely', async () => {
    const pageFetcher = jest.fn().mockResolvedValue({
      title: 'PubMed Study',
      content: 'A'.repeat(2000),
    });
    const service = new AcademicWebSearchService(
      undefined,
      undefined,
      pageFetcher,
    );
    const res = await service.read({
      url: 'https://pubmed.ncbi.nlm.nih.gov/12345678/',
      maxChars: 600,
    });
    expect(res.host).toBe('pubmed.ncbi.nlm.nih.gov');
    expect(res.content).toHaveLength(600);
    expect(res.truncated).toBe(true);
  });
});
