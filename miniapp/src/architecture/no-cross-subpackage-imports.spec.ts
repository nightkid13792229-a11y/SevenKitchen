import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { existsSync } from 'node:fs';
import { resolve, relative, join, dirname, sep } from 'node:path';

/**
 * 分包之间不能互相 require。
 *
 * 2026-11-11 踩过：补货页（staff-purchasing 分包）import 了库存页的 api
 * （staff-inventory 分包），编译不报错，但真机/模拟器里报
 * `module 'pages/staff-inventory/api/inventory.js' is not defined`，整页白屏。
 *
 * 这里把规则固化：只要一条相对导入从 A 分包指向 B 分包，就算违规。
 */

const SRC = resolve(__dirname, '..');
const PAGES_JSON = resolve(SRC, 'pages.json');

type Package = string;

const subpackageRoots = (): string[] => {
  const json = JSON.parse(readFileSync(PAGES_JSON, 'utf8'));
  return (json.subPackages || json.subpackages || [])
    .map((item: any) => String(item.root || '').replace(/^\/+/, ''))
    .filter(Boolean);
};

const packageOf = (filePath: string, roots: string[]): Package => {
  const rel = relative(SRC, filePath).split(sep).join('/');
  for (const root of roots) {
    if (rel === root || rel.startsWith(`${root}/`)) return root;
  }
  return 'main';
};

const walk = (dir: string, out: string[] = []): string[] => {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    const stat = statSync(full);
    if (stat.isDirectory()) {
      if (name === 'node_modules' || name === 'dist') continue;
      walk(full, out);
    } else if (/\.(vue|ts)$/.test(name) && !/\.spec\.ts$/.test(name)) {
      out.push(full);
    }
  }
  return out;
};

const importSpecs = (source: string): string[] => {
  const specs: string[] = [];
  const patterns = [
    /from\s+['"](\.[^'"]+)['"]/g,
    /import\s*\(\s*['"](\.[^'"]+)['"]/g,
  ];
  for (const pattern of patterns) {
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(source))) {
      specs.push(match[1]);
    }
  }
  return specs;
};

/**
 * 2026-11-30：原来这里还挂着一条"历史遗留"豁免 ——
 * `pages/recipe-nutrition-report` 引用 `pages/recipe-designer/assessment`。
 * 当时留的备注是"若它在真机上白屏，需要单独评估迁移到主包公共模块"。
 * 结果真就白屏了：从交付页点「查看详细的营养报告」，整页只剩标题。
 * 现在 `getScenarioLabel` 已搬到主包 `utils/label-mapping`，豁免清零。
 *
 * 不要再加豁免：白屏是顾客点得到的故障，宁可当场把公共逻辑挪回主包。
 */
const KNOWN_ALLOWED: string[] = [];

describe('分包隔离', () => {
  it('不允许从 A 分包相对导入 B 分包的文件', () => {
    const roots = subpackageRoots();
    expect(roots.length).toBeGreaterThan(0);

    const offenders: string[] = [];

    for (const file of walk(SRC)) {
      const from = packageOf(file, roots);
      if (from === 'main') continue;

      const source = readFileSync(file, 'utf8');
      for (const spec of importSpecs(source)) {
        const target = resolve(dirname(file), spec);
        const candidate = [target, `${target}.ts`, `${target}.js`, `${target}.vue`]
          .find((path) => existsSync(path) && statSync(path).isFile());
        if (!candidate) continue;

        const to = packageOf(candidate, roots);
        if (to === 'main' || to === from) continue;

        offenders.push(
          `${relative(SRC, file)} → ${spec}（${from} → ${to}）`,
        );
      }
    }

    const unexpected = offenders.filter(
      (item) => !KNOWN_ALLOWED.some((allowed) => item.startsWith(allowed)),
    );
    expect(unexpected).toEqual([]);
  });
});
