import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

/**
 * 这个文件守的是「已经被删掉的危险做法与退场的旧 Web AI 原料建档链路不要再回来」：
 *   1) 不要再出现早期「自动创建并写入」的 agent 服务；
 *   2) 统一提案审核落库（`IngredientProposalService`）写入营养档案时直接置为 `VERIFIED` 并记录确认人/时间；
 *   3) 保留已应用的迁移历史，避免部署时版本对不上；
 *   4) 确认 2026-12-26 退场的旧 Web 原料 AI 控制器/服务与内置对话层不再复活。
 */
describe('removed AI ingredient creation workflow (auto-write path)', () => {
  const backendRoot = resolve(__dirname, '../..');
  const featureSlug = ['ingredient', 'creation'].join('-');
  const agentSlug = ['ingredient', 'creation', 'agent'].join('-');
  const agentPascal = ['Ingredient', 'Creation', 'Agent'].join('');
  const featureSnake = ['ingredient', 'creation'].join('_');

  const retainedMigrationHistory = [
    join('prisma', 'migrations', `202605270003_add_${featureSnake}_agent`),
    join('prisma', 'migrations', `202605300001_drop_${featureSnake}_agent`),
    join('prisma', 'migrations', '20261220030100_supplement_label_provider_config'),
    join('prisma', 'migrations', '20261225020000_add_ingredient_proposal'),
  ];

  function collectFiles(path: string): string[] {
    if (!existsSync(path)) {
      return [];
    }

    if (statSync(path).isFile()) {
      return [path];
    }

    return readdirSync(path).flatMap((entry) => collectFiles(join(path, entry)));
  }

  it('does not resurrect the removed auto-creating agent service', () => {
    const offenders = collectFiles(join(backendRoot, 'src'))
      .filter((file) => !file.endsWith('.map'))
      .filter((file) => {
        if (relative(backendRoot, file).includes(agentSlug)) {
          return true;
        }
        return readFileSync(file, 'utf8').includes(agentPascal);
      })
      .map((file) => relative(backendRoot, file));

    expect(offenders).toEqual([]);
  });

  it('keeps applied migration history for production deployments', () => {
    for (const path of retainedMigrationHistory) {
      expect(existsSync(join(backendRoot, path))).toBe(true);
    }
  });

  it('统一提案审核通过即确认：营养档案直接 VERIFIED 并带确认人/时间', () => {
    const proposalService = join(
      backendRoot,
      'src',
      'application',
      'ingredient-proposal',
      'ingredient-proposal.service.ts',
    );

    expect(existsSync(proposalService)).toBe(true);
    const source = readFileSync(proposalService, 'utf8');

    expect(source).toMatch(/status:\s*(NutritionFoodStatus\.)?VERIFIED|status:\s*'VERIFIED'/);
    expect(source).not.toMatch(/status:\s*(NutritionFoodStatus\.)?PENDING\b|status:\s*'PENDING'/);
    expect(source).toMatch(/verifiedBy/);
    expect(source).toMatch(/verifiedAt/);
  });

  it('does not resurrect retired embedded web AI ingredient controllers, services, or backend skills', () => {
    const retiredPaths = [
      join('src', 'interfaces', 'controllers', 'ingredient-creation.controller.ts'),
      join('src', 'interfaces', 'controllers', 'supplement-draft.controller.ts'),
      join('src', 'interfaces', 'controllers', 'supplement-agent.controller.ts'),
      join('src', 'application', featureSlug, 'ingredient-draft-agent.service.ts'),
      join('src', 'application', featureSlug, 'supplement-draft-ai.service.ts'),
      join('src', 'application', featureSlug, 'supplement-label-vision.service.ts'),
      join('src', 'application', featureSlug, 'supplement-label-intake.service.ts'),
      join('src', 'application', featureSlug, 'supplement-link-preview.service.ts'),
      join('src', 'application', featureSlug, 'ingredient-creation-commit.service.ts'),
      join('src', 'application', featureSlug, 'food-direct-creation.service.ts'),
      join('src', 'application', 'recipe-designer', 'agent', 'recipe-agent.service.ts'),
      join('src', 'interfaces', 'controllers', 'recipe-agent.controller.ts'),
      join('skills'),
    ];
    for (const rel of retiredPaths) {
      expect(existsSync(join(backendRoot, rel))).toBe(false);
    }
  });
});
