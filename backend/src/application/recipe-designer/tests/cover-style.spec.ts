import {
  buildCoverPrompt,
  COVER_NEGATIVE_RULE,
  COVER_SAFE_AREA_RULE,
  getCoverPreset,
  getCoverSkeleton,
  MAX_COVER_INGREDIENTS,
  pickCoverVariants,
  selectCoverIngredients,
  variantKey,
} from '../cover-style';
import type {
  RecipeCoverIngredient,
  RecipeCoverSupplement,
} from '../recipe-cover-prompt';
import { parseForms } from '../recipe-cover-visual-brief.service';
import { DEFAULT_RECIPE_COVER_PROMPT } from '../recipe-cover-config.service';

const richIngredients: RecipeCoverIngredient[] = [
  { name: '牛霖', preparationMethod: '去油、生重、打碎、充分搅拌', ratioPercent: 38 },
  { name: '三文鱼', preparationMethod: '去刺、生重', ratioPercent: 14 },
  { name: '南瓜', preparationMethod: '熟/去皮', ratioPercent: 12 },
  { name: '小米', preparationMethod: '煮熟后称重', ratioPercent: 8 },
  { name: '藜麦', preparationMethod: '煮熟后称重', ratioPercent: 7 },
  { name: '牛肝', preparationMethod: '去油、打碎', ratioPercent: 6 },
  { name: '芦笋', preparationMethod: '切段', ratioPercent: 5 },
  { name: '红彩椒', preparationMethod: '切丁', ratioPercent: 4 },
  { name: '口蘑', preparationMethod: '切片', ratioPercent: 3 },
  { name: '蓝莓', preparationMethod: '洗净', ratioPercent: 1.5 },
  { name: '葵花籽', preparationMethod: '干重', ratioPercent: 0.8 },
  { name: '亚麻籽油', preparationMethod: '生', ratioPercent: 0.5 },
  { name: '海盐', preparationMethod: '干重', ratioPercent: 0.2 },
];

const supplements: RecipeCoverSupplement[] = [
  { name: '海藻粉', weightG: 0.3 },
  { name: '鱼肝油', weightG: 0.1 },
  { name: '蛋氨酸锌', weightG: 0.15 },
];

function build(overrides: Record<string, unknown> = {}): string {
  return buildCoverPrompt({
    ingredients: richIngredients,
    forms: {},
    preset: getCoverPreset('STONE_WARM'),
    skeleton: getCoverSkeleton('HERO_ARC'),
    ...overrides,
  });
}

describe('selectCoverIngredients · 视觉导演选材', () => {
  it('十几样原料的配方精选到最多 7 种，同类谷物只留 1 种、不硬塞微量油盐籽', () => {
    const selected = selectCoverIngredients(richIngredients);

    expect(selected.length).toBeLessThanOrEqual(MAX_COVER_INGREDIENTS);
    expect(selected.map((i) => i.name)).toEqual([
      '牛霖',
      '三文鱼',
      '南瓜',
      '小米',
      '牛肝',
      '芦笋',
      '红彩椒',
    ]);
    // 第二种谷物藜麦、微量油/盐/籽被克制省略，避免画面拥挤
    expect(selected.map((i) => i.name)).not.toContain('藜麦');
    expect(selected.map((i) => i.name)).not.toContain('海盐');
    expect(selected.map((i) => i.name)).not.toContain('亚麻籽油');
  });

  it('多种内脏时最多选 1 种上镜，避免多碗生内脏抢镜', () => {
    const selected = selectCoverIngredients([
      { name: '鸭胸', ratioPercent: 50 },
      { name: '鸭肝', ratioPercent: 10 },
      { name: '鸭心', ratioPercent: 8 },
      { name: '鸭胗', ratioPercent: 7 },
      { name: '南瓜', ratioPercent: 15 },
      { name: '西蓝花', ratioPercent: 10 },
    ]);

    expect(selected.map((i) => i.name)).toEqual(['鸭胸', '南瓜', '鸭肝', '西蓝花']);
  });
});

describe('buildCoverPrompt · 视觉导演与防穿帮规则', () => {
  it('清单严格对应精选后的 7 种食材，并禁止添加额外食材与空碗', () => {
    const prompt = build();

    expect(prompt).toContain(
      '画面中必须且只能出现以下 7 种精选核心食材，严禁添加清单以外的任何食材：牛霖、三文鱼、南瓜、小米、牛肝、芦笋、红彩椒。',
    );
    expect(prompt).toContain(COVER_SAFE_AREA_RULE);
    expect(prompt).toContain(COVER_NEGATIVE_RULE);
    expect(prompt).toContain('严禁出现任何空碗');
    expect(prompt).toContain('严禁把鱼排和鱼头拼在一起');
  });

  it('大型鱼（三文鱼）一律厚切带皮鱼排且不画鱼头，即使文本模型误写「整条/鱼头」也会被强行纠偏', () => {
    const prompt = build({
      forms: {
        三文鱼: '整条鱼，鱼头鱼尾完整',
      },
    });

    expect(prompt).toContain('厚切带皮三文鱼排');
    expect(prompt).toContain('无鱼头鱼尾');
    expect(prompt).not.toContain('三文鱼 — 整条鱼');
    expect(prompt).not.toContain('鱼头鱼尾完整');
  });

  it('小型鱼（青花鱼/沙丁鱼）仍画完整银皮小鱼，不附加橙粉肉色', () => {
    const prompt = build({
      ingredients: [
        { name: '鸡胸', ratioPercent: 60 },
        { name: '青花鱼', ratioPercent: 25 },
        { name: '南瓜', ratioPercent: 15 },
      ],
    });

    expect(prompt).toContain('整条完整青花鱼');
    expect(prompt).toContain('银蓝色鱼皮带深色条纹');
  });

  it('内脏（牛肝）强制盛放在小陶碗里置于侧后方，无血水', () => {
    const prompt = build({
      forms: {
        牛肝: '整块新鲜牛肝',
      },
    });

    expect(prompt).toContain('牛肝 — 整块新鲜牛肝，干净盛放在小陶碗里置于主料侧后方，无血水');
  });

  it('食品种类充足（>=5）时不额外堆补剂粉碟；种类极少时最多克制点缀 1 处天然形态', () => {
    const richPrompt = build({ supplements });
    expect(richPrompt).not.toContain('自然点缀');
    expect(richPrompt).not.toContain('一小碟');

    const minimalPrompt = build({
      ingredients: [
        { name: '鸡胸', ratioPercent: 70 },
        { name: '南瓜', ratioPercent: 30 },
      ],
      supplements,
    });
    expect(minimalPrompt).toContain('自然点缀');
    expect(minimalPrompt).toContain('深绿色天然藻粉');
  });

  it('支持传入质检纠错指令用于定向重画', () => {
    const prompt = build({
      fixInstruction: '彻底移除右下角空碗，把三文鱼改成厚切鱼排',
    });

    expect(prompt).toContain(
      '本次重画必须严格修正以下问题：彻底移除右下角空碗，把三文鱼改成厚切鱼排。',
    );
  });

  it('三张候选同时拉开 3 套台面色调 AND 3 套不同构图机位', () => {
    const variants = pickCoverVariants(3, [], () => 0.5);
    expect(new Set(variants.map((v) => v.preset)).size).toBe(3);
    expect(new Set(variants.map((v) => v.skeleton)).size).toBe(3);

    const prompts = variants.map((variant) =>
      buildCoverPrompt({
        ingredients: richIngredients,
        forms: {},
        preset: getCoverPreset(variant.preset),
        skeleton: getCoverSkeleton(variant.skeleton),
      }),
    );
    expect(new Set(prompts).size).toBe(3);
    expect(prompts.some((p) => p.includes('斜上方 45–50°'))).toBe(true);
    expect(prompts.some((p) => p.includes('高角度 72–78°'))).toBe(true);
    expect(prompts.some((p) => p.includes('低角度 30–35°'))).toBe(true);
  });
});

describe('pickCoverVariants', () => {
  it('返回指定数量且预设与构图均不重复', () => {
    const picked = pickCoverVariants(3, [], () => 0.3);
    expect(picked).toHaveLength(3);
    expect(new Set(picked.map(variantKey)).size).toBe(3);
    expect(new Set(picked.map((v) => v.preset)).size).toBe(3);
    expect(new Set(picked.map((v) => v.skeleton)).size).toBe(3);
  });

  it('优先避开最近用过的组合', () => {
    const recent = ['STONE_WARM:HERO_ARC'];
    for (let i = 0; i < 8; i += 1) {
      const picked = pickCoverVariants(2, recent);
      expect(picked.map(variantKey)).not.toContain('STONE_WARM:HERO_ARC');
    }
  });

  it('数量被夹在 1–3 之间', () => {
    expect(pickCoverVariants(0)).toHaveLength(1);
    expect(pickCoverVariants(99)).toHaveLength(3);
  });
});

describe('parseForms', () => {
  it('解析「名称｜形态」并去掉序号和列表符号', () => {
    const forms = parseForms(
      ['1. 牛霖｜整块平放，表面朝上', '- 糙米：装在小陶碗里', '· 南瓜 | 带皮厚切'].join(
        '\n',
      ),
      ['牛霖', '糙米', '南瓜'],
    );
    expect(forms).toEqual({
      牛霖: '整块平放，表面朝上',
      糙米: '装在小陶碗里',
      南瓜: '带皮厚切',
    });
  });

  it('没有可用行时返回空对象，让调用方兜底', () => {
    expect(parseForms('这是一段没有格式的文字。', ['牛霖'])).toEqual({});
    expect(parseForms(null, ['牛霖'])).toEqual({});
  });
});

describe('DEFAULT_RECIPE_COVER_PROMPT', () => {
  it('明确区分大型鱼画鱼排不画鱼头、内脏装小陶碗、不读预处理', () => {
    expect(DEFAULT_RECIPE_COVER_PROMPT).toContain('不要看食谱里的预处理字段');
    expect(DEFAULT_RECIPE_COVER_PROMPT).toContain('厚切带皮鱼排');
    expect(DEFAULT_RECIPE_COVER_PROMPT).toContain('不画鱼头');
    expect(DEFAULT_RECIPE_COVER_PROMPT).toContain('干净盛放在小陶碗里');
    expect(DEFAULT_RECIPE_COVER_PROMPT).not.toContain('鱼头鱼尾完整');
  });
});
