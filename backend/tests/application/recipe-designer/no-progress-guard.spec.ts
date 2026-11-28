import {
  NoProgressGuard,
  previewFingerprint,
} from '../../../src/application/recipe-designer/agent/no-progress-guard';

/**
 * 2026-11-29 生产事故：模型对同一份配方连续试算 277 次（每 2.5 秒一次），
 * 配方一字未改，直到上下文撑爆 HTTP 400 才停。这里守住"同一结果反复出现"。
 */
describe('NoProgressGuard', () => {
  it('同一个指纹重复到上限才熔断', () => {
    const guard = new NoProgressGuard(3);

    expect(guard.hit('same')).toBe(false);
    expect(guard.hit('same')).toBe(false);
    expect(guard.hit('same')).toBe(true);
  });

  it('不同指纹各自计数，不会互相触发', () => {
    const guard = new NoProgressGuard(3);

    guard.hit('a');
    guard.hit('b');
    guard.hit('a');

    expect(guard.hit('b')).toBe(false);
    expect(guard.hit('b')).toBe(true);
  });

  it('计数是累计的，不是"连续"的：中间穿插别的结果也算', () => {
    const guard = new NoProgressGuard(3);

    guard.hit('a');
    guard.hit('b');
    guard.hit('c');

    expect(guard.hit('a')).toBe(false);
    expect(guard.hit('a')).toBe(true);
  });
});

describe('previewFingerprint', () => {
  it('同样内容的试算结果给出同一个指纹', () => {
    const data = {
      isCompliant: false,
      contentRevision: 36,
      gaps: [{ key: 'zinc', value: 1.2 }],
    };

    expect(previewFingerprint({ ok: true, data })).toBe(
      previewFingerprint({ ok: true, data: JSON.parse(JSON.stringify(data)) }),
    );
  });

  it('配方改过（contentRevision 变了）就算新指纹', () => {
    const base = { ok: true, data: { contentRevision: 36, gaps: [] } };

    expect(
      previewFingerprint(base) ===
        previewFingerprint({
          ok: true,
          data: { contentRevision: 37, gaps: [] },
        }),
    ).toBe(false);
  });

  it('工具报错也带指纹，不让失败结果无限重试', () => {
    const failed = { ok: false, error: { code: 'NO_DATA' } } as never;

    expect(previewFingerprint(failed)).toBe(previewFingerprint(failed));
  });
});
