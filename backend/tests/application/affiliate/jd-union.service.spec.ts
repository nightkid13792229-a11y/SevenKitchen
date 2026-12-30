import {
  JdPromotionError,
  JdUnionService,
  appendIherbAffiliateParams,
  enrichPurchaseLinkForPublic,
  extractJdConvertibleUrl,
  formatChinaTimestamp,
  isJdPermanentClickUrl,
  isJdRawItemUrl,
  signJdOpenPlatformParams,
} from '../../../src/application/affiliate/jd-union.service';

describe('JdUnionService helpers', () => {
  it('extracts convertible JD URLs from bare links and pasted copy', () => {
    expect(extractJdConvertibleUrl('https://u.jd.com/hrVg20a')).toBe(
      'https://u.jd.com/hrVg20a',
    );
    expect(
      extractJdConvertibleUrl(
        '诺奥B50 推荐下单：https://union-click.jd.com/jdc?e=&p=abc123，限时好价',
      ),
    ).toBe('https://union-click.jd.com/jdc?e=&p=abc123');
    expect(
      extractJdConvertibleUrl('https://jingfen.jd.com/detail/VgDXlT9h.html'),
    ).toBe('https://jingfen.jd.com/detail/VgDXlT9h.html');
    // Plain legacy 京口令 without URL returns null
    expect(
      extractJdConvertibleUrl(
        '14:/！S93UK9rzPnO7Tz7V！ CA3576 ，↷鯨△Doōδng诺奥（NOW）B50',
      ),
    ).toBeNull();
    // Raw item.jd.com SKU URL is not convertible via API
    expect(
      extractJdConvertibleUrl('https://item.jd.com/100242439183.html'),
    ).toBeNull();
    expect(isJdRawItemUrl('https://item.jd.com/100242439183.html')).toBe(true);
    expect(
      isJdPermanentClickUrl('https://union-click.jd.com/jdc?e=&p=test'),
    ).toBe(true);
  });

  it('signs JD routerjson params deterministically with uppercase MD5', () => {
    const sign = signJdOpenPlatformParams(
      {
        b: '2',
        a: '1',
        sign: 'ignored',
      },
      'secret',
    );
    // md5("secreta1b2secret")
    expect(sign).toBe('EF16F26C937CF52AE6F85DF2FD08B24A');
  });

  it('formats China UTC+8 timestamp properly', () => {
    const utcDate = new Date('2026-12-30T16:05:09.000Z');
    expect(formatChinaTimestamp(utcDate)).toBe('2026-12-31 00:05:09');
  });

  it('appends iHerb affiliate params idempotently and ignores non-iHerb URLs', () => {
    expect(
      appendIherbAffiliateParams(
        'https://cn.iherb.com/pr/now-foods-vitamin-e-liquid-1-fl-oz-30-ml/117143',
        'rcode=SEVEN123',
      ),
    ).toBe(
      'https://cn.iherb.com/pr/now-foods-vitamin-e-liquid-1-fl-oz-30-ml/117143?rcode=SEVEN123',
    );

    // Preserves existing query params and does not overwrite an existing rcode
    expect(
      appendIherbAffiliateParams(
        'https://cn.iherb.com/pr/solgar/48611?rcode=CUSTOM&foo=1',
        '?rcode=SEVEN123&utm_source=sk',
      ),
    ).toBe(
      'https://cn.iherb.com/pr/solgar/48611?rcode=CUSTOM&foo=1&utm_source=sk',
    );

    // Non-iHerb URL untouched
    expect(
      appendIherbAffiliateParams('https://u.jd.com/hrVg20a', 'rcode=SEVEN123'),
    ).toBe('https://u.jd.com/hrVg20a');
  });

  it('enriches public purchaseLink for IHERB while leaving JD/TAOBAO intact', () => {
    const iherb = enrichPurchaseLinkForPublic(
      {
        platform: 'IHERB',
        url: 'https://cn.iherb.com/pr/now/117143',
      },
      'rcode=SK888',
    );
    expect(iherb).toEqual({
      platform: 'IHERB',
      url: 'https://cn.iherb.com/pr/now/117143?rcode=SK888',
    });

    const jd = { platform: 'JD', url: 'https://union-click.jd.com/jdc?e=&p=1' };
    expect(enrichPurchaseLinkForPublic(jd, 'rcode=SK888')).toBe(jd);
  });
});

describe('JdUnionService API & health check', () => {
  const originalEnv = { ...process.env };
  const originalFetch = global.fetch;

  beforeEach(() => {
    process.env.JD_UNION_APP_KEY = 'test-key';
    process.env.JD_UNION_APP_SECRET = 'test-secret';
    process.env.JD_UNION_SITE_ID = '4112371726';
    delete process.env.JD_UNION_POSITION_ID;
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    global.fetch = originalFetch;
    jest.restoreAllMocks();
  });

  it('converts a JD u.jd.com short link to a permanent clickURL', async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        jd_union_open_promotion_common_get_responce: {
          code: '0',
          getResult: JSON.stringify({
            code: 200,
            message: 'success',
            data: {
              clickURL: 'https://union-click.jd.com/jdc?e=&p=PERMANENT',
            },
          }),
        },
      }),
    } as any);

    const prisma: any = { ingredient: { findMany: jest.fn(), update: jest.fn() } };
    const service = new JdUnionService(prisma);

    const result = await service.convertPromotionUrl('https://u.jd.com/hrVg20a');
    expect(result.clickUrl).toBe(
      'https://union-click.jd.com/jdc?e=&p=PERMANENT',
    );
    expect(result.sourceUrl).toBe('https://u.jd.com/hrVg20a');
    expect(global.fetch).toHaveBeenCalledTimes(1);
  });

  it('classifies off-shelf JD items as OFF_SHELF JdPromotionError', async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        jd_union_open_promotion_common_get_responce: {
          code: '0',
          getResult: JSON.stringify({
            code: 2001104,
            message: '商品不在推广中',
          }),
        },
      }),
    } as any);

    const prisma: any = { ingredient: { findMany: jest.fn(), update: jest.fn() } };
    const service = new JdUnionService(prisma);

    await expect(
      service.convertPromotionUrl('https://union-click.jd.com/jdc?e=&p=DEAD'),
    ).rejects.toMatchObject({
      name: 'JdPromotionError',
      healthStatus: 'OFF_SHELF',
    });
  });

  it('checks all DIY JD links and persists OK, OFF_SHELF, and LEGACY_JKL statuses', async () => {
    global.fetch = jest
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          jd_union_open_promotion_common_get_responce: {
            code: '0',
            getResult: JSON.stringify({
              code: 200,
              message: 'success',
              data: {
                clickURL: 'https://union-click.jd.com/jdc?e=&p=FRESH',
              },
            }),
          },
        }),
      } as any)
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          jd_union_open_promotion_common_get_responce: {
            code: '0',
            getResult: JSON.stringify({
              code: 2001104,
              message: '商品不在推广中',
            }),
          },
        }),
      } as any);

    const prisma: any = {
      ingredient: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'ing-ok',
            name: 'B族维生素',
            brand: 'NOW',
            productModel: 'B-50',
            properties: {
              image_url: 'https://img.sevenkitchen.cloud/1.jpg',
              purchase_link: {
                platform: 'JD',
                url: 'https://u.jd.com/hrVg20a',
              },
            },
          },
          {
            id: 'ing-off',
            name: '骨粉',
            brand: 'KAL',
            productModel: '250片',
            properties: {
              purchase_link: {
                platform: 'JD',
                url: 'https://union-click.jd.com/jdc?e=&p=OLD_DEAD',
              },
            },
          },
          {
            id: 'ing-legacy',
            name: '柠檬酸镁',
            brand: 'NOW',
            productModel: '120粒',
            properties: {
              purchase_link: {
                platform: 'JD',
                url: '17:/诺奥柠檬酸镁！U66bU5y0k0szXuSL！ CA1565',
              },
            },
          },
          {
            id: 'ing-tb',
            name: '鱼肝油',
            brand: 'NOW',
            productModel: '250粒',
            properties: {
              purchase_link: {
                platform: 'TAOBAO',
                url: '98￥ HU287 Zjh06I9AUuY￥ https://m.tb.cn/h.QaMU2vz',
              },
            },
          },
        ]),
        update: jest.fn().mockResolvedValue({}),
      },
    };

    const service = new JdUnionService(prisma);
    const summary = await service.checkAllJdLinksHealth({ spacingMs: 0 });

    expect(summary.totalJdLinks).toBe(3);
    expect(summary.okCount).toBe(1);
    expect(summary.offShelfCount).toBe(1);
    expect(summary.legacyJklCount).toBe(1);
    expect(summary.errorCount).toBe(0);
    expect(prisma.ingredient.update).toHaveBeenCalledTimes(3);

    // Preserved image_url and upgraded url to permanent clickURL for ing-ok
    expect(prisma.ingredient.update.mock.calls[0][0]).toMatchObject({
      where: { id: 'ing-ok' },
      data: {
        properties: {
          image_url: 'https://img.sevenkitchen.cloud/1.jpg',
          purchase_link: expect.objectContaining({
            platform: 'JD',
            url: 'https://union-click.jd.com/jdc?e=&p=FRESH',
            sourceUrl: 'https://u.jd.com/hrVg20a',
            healthStatus: 'OK',
          }),
        },
      },
    });

    // Preserved existing url while flagging OFF_SHELF for ing-off
    expect(prisma.ingredient.update.mock.calls[1][0]).toMatchObject({
      where: { id: 'ing-off' },
      data: {
        properties: {
          purchase_link: expect.objectContaining({
            platform: 'JD',
            url: 'https://union-click.jd.com/jdc?e=&p=OLD_DEAD',
            healthStatus: 'OFF_SHELF',
            healthMessage: '商品不在推广中',
          }),
        },
      },
    });

    // Flagged legacy 京口令 without deleting it
    expect(prisma.ingredient.update.mock.calls[2][0]).toMatchObject({
      where: { id: 'ing-legacy' },
      data: {
        properties: {
          purchase_link: expect.objectContaining({
            platform: 'JD',
            healthStatus: 'LEGACY_JKL',
          }),
        },
      },
    });
  });

  it('rejects raw item.jd.com SKU URLs with helpful Chinese guidance', async () => {
    const prisma: any = { ingredient: { findMany: jest.fn(), update: jest.fn() } };
    const service = new JdUnionService(prisma);

    await expect(
      service.convertPromotionUrl('https://item.jd.com/100242439183.html'),
    ).rejects.toThrow(JdPromotionError);
  });
});
