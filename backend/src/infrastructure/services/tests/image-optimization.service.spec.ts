import sharp from 'sharp';
import { ImageOptimizationService } from '../image-optimization.service';

function isProgressiveJpeg(buffer: Buffer): boolean {
  // SOF2 marker (0xFF 0xC2) indicates progressive JPEG; SOF0 (0xFF 0xC0) is baseline
  for (let i = 0; i < buffer.length - 1; i++) {
    if (buffer[i] === 0xff && buffer[i + 1] === 0xc2) {
      return true;
    }
  }
  return false;
}

describe('ImageOptimizationService', () => {
  const service = new ImageOptimizationService();

  it('optimizes recipe-cover to 750x422 baseline JPEG within 55KB for WeChat share card compatibility', async () => {
    const raw = await sharp({
      create: {
        width: 1344,
        height: 756,
        channels: 3,
        background: { r: 220, g: 185, b: 145 },
      },
    })
      .png()
      .toBuffer();

    const result = await service.optimizeForUpload(raw, 'recipe-cover');

    expect(result.contentType).toBe('image/jpeg');
    expect(result.width).toBe(750);
    expect(result.height).toBe(422);
    expect(result.sizeBytes).toBeLessThanOrEqual(55 * 1024);
    expect(isProgressiveJpeg(result.buffer)).toBe(false);
  });
});
