import sharp from 'sharp';
import { ImageOptimizationService } from '../image-optimization.service';

function isProgressiveJpeg(buffer: Buffer): boolean {
  // SOF2 marker (0xFF 0xC2) indicates progressive JPEG; SOF0 (0xFF 0xC0) is baseline
  let i = 2;
  while (i < buffer.length - 1) {
    if (buffer[i] !== 0xff) {
      i += 1;
      continue;
    }
    const marker = buffer[i + 1];
    if (marker === 0xc2) {
      return true;
    }
    if (marker === 0xc0 || marker === 0xc1) {
      return false;
    }
    if (
      marker === 0xd8 ||
      marker === 0xd9 ||
      marker === 0x01 ||
      (marker >= 0xd0 && marker <= 0xd7)
    ) {
      i += 2;
      continue;
    }
    if (i + 3 >= buffer.length) {
      break;
    }
    const segLen = (buffer[i + 2] << 8) | buffer[i + 3];
    i += 2 + segLen;
  }
  return false;
}

/** 生成高细节、强纹理的 1344x756 图像，确保在高质量档下显著超过 55KB，真实触发逐档降质回路 */
async function createHighDetailImageBuffer(
  width = 1344,
  height = 756,
): Promise<Buffer> {
  const raw = Buffer.alloc(width * height * 3);
  let seed = 0x12345678;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      const idx = (y * width + x) * 3;
      const stripe = ((x * 7 + y * 13) & 0xff);
      raw[idx] = (stripe + ((seed >>> 24) & 0x7f)) & 0xff;
      raw[idx + 1] = (((x * 11 ^ y * 5) & 0xff) + ((seed >>> 16) & 0x7f)) & 0xff;
      raw[idx + 2] = (((x * 3 + y * 19) & 0xff) + ((seed >>> 8) & 0x7f)) & 0xff;
    }
  }
  return sharp(raw, { raw: { width, height, channels: 3 } }).png().toBuffer();
}

describe('ImageOptimizationService', () => {
  const service = new ImageOptimizationService();

  it('optimizes high-detail recipe-cover via quality fallback into 750x422 baseline JPEG within 55KB', async () => {
    const highDetailPng = await createHighDetailImageBuffer(1344, 756);

    // Confirm quality 82 alone exceeds 55KB so this test genuinely exercises the fallback loop
    const q82 = await sharp(highDetailPng)
      .resize({ width: 750, height: 422, fit: 'cover', position: 'centre' })
      .jpeg({ quality: 82, mozjpeg: false, progressive: false, optimiseCoding: true })
      .toBuffer();
    expect(q82.length).toBeGreaterThan(55 * 1024);

    const result = await service.optimizeForUpload(highDetailPng, 'recipe-cover');

    expect(result.contentType).toBe('image/jpeg');
    expect(result.width).toBe(750);
    expect(result.height).toBe(422);
    expect(result.sizeBytes).toBeLessThanOrEqual(55 * 1024);
    expect(isProgressiveJpeg(result.buffer)).toBe(false);
  });

  it('keeps home-header-bg at 1125x600 within 220KB using mozjpeg compression', async () => {
    const highDetailPng = await createHighDetailImageBuffer(1344, 756);
    const result = await service.optimizeForUpload(highDetailPng, 'home-header-bg');

    expect(result.contentType).toBe('image/jpeg');
    expect(result.width).toBe(1125);
    expect(result.height).toBe(600);
    expect(result.sizeBytes).toBeLessThanOrEqual(220 * 1024);
  });
});
