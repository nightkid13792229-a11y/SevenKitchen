jest.mock('node:dns/promises', () => ({
  lookup: jest.fn(),
}));

import * as dns from 'node:dns/promises';
import {
  AcademicWebSearchService,
  isAllowedAcademicHost,
  isPrivateOrLoopbackHost,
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

  it('blocks IPv6 hex-mapped loopback, full fe80::/10 link-local, and ff00::/8 multicast addresses', () => {
    expect(isPrivateOrLoopbackHost('::ffff:7f00:1')).toBe(true);
    expect(isPrivateOrLoopbackHost('::ffff:a00:1')).toBe(true);
    expect(isPrivateOrLoopbackHost('fe90::1')).toBe(true);
    expect(isPrivateOrLoopbackHost('febf::1')).toBe(true);
    expect(isPrivateOrLoopbackHost('ff02::1')).toBe(true);
    expect(isPrivateOrLoopbackHost('2606:4700:4700::1111')).toBe(false);
  });

  it('rejects unsafe 3xx redirects (non-academic host, non-http scheme, private IP) and private DNS rebinding without falling back to r.jina.ai', async () => {
    const lookupMock = dns.lookup as unknown as jest.Mock;
    lookupMock.mockResolvedValue([{ address: '130.14.29.110', family: 4 }]);
    const originalFetch = global.fetch;

    try {
      const fetchMock = jest.fn();
      global.fetch = fetchMock as any;
      const service = new AcademicWebSearchService(undefined);

      // 1. Redirect to non-academic marketing/community host
      fetchMock.mockResolvedValueOnce(
        new Response(null, {
          status: 302,
          headers: { location: 'https://www.zhihu.com/question/999' },
        }),
      );
      await expect(
        service.read({ url: 'https://pubmed.ncbi.nlm.nih.gov/12345678/' }),
      ).rejects.toThrow(/非可信学术来源/);
      expect(fetchMock).toHaveBeenCalledTimes(1);

      // 2. Redirect to non-http/https scheme (must NOT swallow error & retry r.jina.ai)
      fetchMock.mockClear();
      fetchMock.mockResolvedValueOnce(
        new Response(null, {
          status: 302,
          headers: { location: 'file:///etc/passwd' },
        }),
      );
      await expect(
        service.read({ url: 'https://pubmed.ncbi.nlm.nih.gov/12345678/' }),
      ).rejects.toThrow(/不允许重定向/);
      expect(fetchMock).toHaveBeenCalledTimes(1);

      // 3. Redirect to private loopback IP
      fetchMock.mockClear();
      fetchMock.mockResolvedValueOnce(
        new Response(null, {
          status: 302,
          headers: { location: 'http://127.0.0.1:3011/internal' },
        }),
      );
      await expect(
        service.read({ url: 'https://pubmed.ncbi.nlm.nih.gov/12345678/' }),
      ).rejects.toThrow(/不允许访问/);
      expect(fetchMock).toHaveBeenCalledTimes(1);

      // 4. DNS rebinding returning IPv6 hex-mapped loopback (::ffff:7f00:1)
      fetchMock.mockClear();
      lookupMock.mockResolvedValueOnce([{ address: '::ffff:7f00:1', family: 6 }]);
      await expect(
        service.read({ url: 'https://pubmed.ncbi.nlm.nih.gov/12345678/' }),
      ).rejects.toThrow(/已拦截访问|不允许访问/);
      expect(fetchMock).not.toHaveBeenCalled();
    } finally {
      global.fetch = originalFetch;
      lookupMock.mockReset();
    }
  });
});
