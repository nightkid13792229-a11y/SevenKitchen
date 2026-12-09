import { existsSync, readFileSync } from 'fs';
import { join } from 'path';

const readProjectFile = (...segments: string[]) =>
  readFileSync(join(__dirname, '../..', ...segments), 'utf8');

const modelBlock = (schema: string, modelName: string) => {
  const match = schema.match(
    new RegExp(`model ${modelName} \\{[\\s\\S]*?\\n\\}`),
  );
  expect(match).not.toBeNull();
  return match?.[0] ?? '';
};

describe('周期阶梯折扣配置 · GlobalConfig schema & migration', () => {
  const schema = readProjectFile('prisma/schema.prisma');

  it('GlobalConfig 新增 cycle15DiscountRate(0.98) 与 cycle30DiscountRate(0.95)', () => {
    const block = modelBlock(schema, 'GlobalConfig');
    expect(block).toMatch(
      /cycle15DiscountRate\s+Decimal\s+@default\(0\.98\)\s+@map\("cycle_15_discount_rate"\)\s+@db\.Decimal\(5,\s*4\)/,
    );
    expect(block).toMatch(
      /cycle30DiscountRate\s+Decimal\s+@default\(0\.95\)\s+@map\("cycle_30_discount_rate"\)\s+@db\.Decimal\(5,\s*4\)/,
    );
  });

  it('migration 只给 global_config 加两列，不删改既有表或列', () => {
    const path = join(
      __dirname,
      '../..',
      'prisma/migrations/20261210002000_global_config_cycle_discounts/migration.sql',
    );
    expect(existsSync(path)).toBe(true);

    const sql = readFileSync(path, 'utf8');
    expect(sql).toMatch(/ALTER TABLE "global_config"/);
    expect(sql).toMatch(
      /ADD COLUMN "cycle_15_discount_rate" DECIMAL\(5,4\) NOT NULL DEFAULT 0\.98/,
    );
    expect(sql).toMatch(
      /ADD COLUMN "cycle_30_discount_rate" DECIMAL\(5,4\) NOT NULL DEFAULT 0\.95/,
    );
    expect(sql).not.toMatch(/DROP TABLE/i);
    expect(sql).not.toMatch(/DROP COLUMN/i);
    expect(sql).not.toMatch(/ALTER COLUMN/i);
  });
});
