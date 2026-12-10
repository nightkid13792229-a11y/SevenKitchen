import { existsSync, readFileSync } from 'fs';
import { join, resolve } from 'path';
import type { AgentDesignStage, AgentPhase } from './phase-policy';

const PHASE_SKILLS: Record<AgentPhase, string[]> = {
  PLAN: ['recipe-plan'],
  SELECT: ['recipe-selection'],
  DESIGN: [
    'recipe-design',
    'recipe-assessment',
    'recipe-supplement',
    'recipe-production',
  ],
};

const DESIGN_STAGE_SKILLS: Record<AgentDesignStage, string[]> = {
  FOOD: ['recipe-ingredients', 'recipe-food-stage', 'recipe-production'],
  SUPPLEMENT: [
    'recipe-supplement-stage',
    'recipe-assessment',
    'recipe-production',
  ],
};

const cache = new Map<string, string>();

/** 清除内存 Skill 缓存（供单元测试热重载或调试）。 */
export function clearSkillCache(): void {
  cache.clear();
}

/** 读阶段 Skill；ORDER 与 CATALOG 在 DESIGN 阶段统一按 FOOD / SUPPLEMENT 两段式加载。 */
export function loadSkillsForPhase(
  phase: AgentPhase,
  flow?: 'ORDER' | 'CATALOG',
  designStage?: AgentDesignStage,
): string {
  const names =
    phase === 'DESIGN'
      ? (DESIGN_STAGE_SKILLS[designStage ?? 'FOOD'] ?? PHASE_SKILLS.DESIGN)
      : flow === 'CATALOG' && (phase === 'PLAN' || phase === 'SELECT')
        ? ['recipe-plan', 'recipe-catalog-planning']
        : (PHASE_SKILLS[phase] ?? []);
  return names
    .map((name) => loadSkill(name))
    .filter(Boolean)
    .join('\n\n---\n\n');
}

function loadSkill(name: string): string {
  const cached = cache.get(name);
  if (cached !== undefined) return cached;
  const candidates = [
    resolve(__dirname, '../../../../skills', name, 'SKILL.md'),
    join(process.cwd(), 'skills', name, 'SKILL.md'),
    join(process.cwd(), 'dist', 'skills', name, 'SKILL.md'),
  ];
  for (const path of candidates) {
    if (!existsSync(path)) continue;
    const text = readFileSync(path, 'utf8');
    cache.set(name, text);
    return text;
  }
  cache.set(name, '');
  return '';
}
