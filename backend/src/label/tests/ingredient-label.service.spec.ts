import {
  formatPhysicalFormLabel,
  IngredientLabelService,
} from '../ingredient-label.service';

function readPngDimensions(base64: string): { width: number; height: number } {
  const buf = Buffer.from(base64, 'base64');
  // PNG signature: 89 50 4E 47 0D 0A 1A 0A
  expect(buf.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
  return {
    width: buf.readUInt32BE(16),
    height: buf.readUInt32BE(20),
  };
}

describe('IngredientLabelService (40x60mm portrait A1)', () => {
  const service = new IngredientLabelService();

  it('maps physical forms to expected Chinese labels', () => {
    expect(formatPhysicalFormLabel('POWDER')).toBe('粉末');
    expect(formatPhysicalFormLabel('TABLET')).toBe('片剂');
    expect(formatPhysicalFormLabel('CAPSULE')).toBe('胶囊');
    expect(formatPhysicalFormLabel('LIQUID')).toBe('液体');
    expect(formatPhysicalFormLabel(null)).toBeNull();
  });

  it('renders a 320x480 PNG for SUPPLEMENT with printed brand and expiry date', () => {
    const withBrand = service.generateLabelImage({
      ingredientName: '碘化钾',
      ingredientType: 'SUPPLEMENT',
      brand: 'NOW FOODS',
      physicalForm: 'TABLET',
      specText: '180片/瓶，225mcg碘/片',
      expiryDate: '2027-08-31',
    });
    const withoutBrand = service.generateLabelImage({
      ingredientName: '碘化钾',
      ingredientType: 'SUPPLEMENT',
      brand: null,
      physicalForm: 'TABLET',
      specText: '180片/瓶，225mcg碘/片',
      expiryDate: '2027-08-31',
    });

    expect(readPngDimensions(withBrand)).toEqual({ width: 320, height: 480 });
    expect(readPngDimensions(withoutBrand)).toEqual({ width: 320, height: 480 });
    expect(withBrand).not.toBe(withoutBrand);
  });

  it('renders a 320x480 PNG for SUPPLEMENT with blank expiry (handwrite line), long name, and long brand', () => {
    const base64 = service.generateLabelImage({
      ingredientName: '维生素E软胶囊',
      ingredientType: 'SUPPLEMENT',
      brand: 'California Gold Nutrition',
      physicalForm: 'CAPSULE',
      specText: '200IU/粒，100粒/瓶（Vegan Omega-3 EPA+DHA）',
      expiryDate: null,
    });

    const dims = readPngDimensions(base64);
    expect(dims).toEqual({ width: 320, height: 480 });
  });

  it('renders a 320x480 PNG for FOOD containing only ingredient name', () => {
    const base64 = service.generateLabelImage({
      ingredientName: '鸡胸肉',
      ingredientType: 'FOOD',
    });

    const dims = readPngDimensions(base64);
    expect(dims).toEqual({ width: 320, height: 480 });
  });
});
