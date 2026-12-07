/**
 * 封面「视觉导演 + 品牌层 + 3预设 × 3构图骨架」拼装规则（2026-12-07 质控升级版）
 *
 * 设计原则：
 *   · 视觉导演做减法：从整份配方精选最多 7 种最具代表性与色彩层次的核心食材（同类谷物/内脏不扎堆、微量调料与过多补剂粉碟不强塞），留足呼吸空间；
 *   · 彻底消除形态冲突：大型鱼（三文鱼/鳕鱼等）画「厚切带皮鱼排、无鱼头」，仅小鱼（沙丁鱼/青花鱼/秋刀鱼）画整条；内脏装小陶碗置于侧后方，干净不显生猛；
 *   · 道具按需出现：不再写死固定数量的碗碟，严禁出现空碗/空碟；
 *   · 3 套浅色品牌光影预设 × 3 套差异化构图骨架（斜拍餐桌 / 高角度极简陈列 / 近景电影感景深），让 3 张候选真正有风格区分度。
 *
 * 这一层是纯函数，不碰网络和数据库，方便测试与回归。
 */

import type {
  RecipeCoverIngredient,
  RecipeCoverSupplement,
} from './recipe-cover-prompt';

export type CoverPresetId = 'STONE_WARM' | 'MARBLE_COOL' | 'OAK_CREAM';
export type CoverSkeletonId =
  | 'HERO_ARC'
  | 'EDITORIAL_OVERHEAD'
  | 'CLOSEUP_DEPTH';

export interface CoverPreset {
  id: CoverPresetId;
  label: string;
  /** 台面描述（一句话，直接进提示词） */
  surface: string;
  /** 背景描述（一句话） */
  background: string;
  /** 器皿与布景风格（按需出现，不写死碗的数量，杜绝空碗） */
  props: string;
  /** 色调描述 */
  tone: string;
}

export interface CoverSkeleton {
  id: CoverSkeletonId;
  label: string;
  /** 机位与镜头规则 */
  camera: string;
  /** 摆法总述 */
  guide: string;
}

/** 三套浅色品牌台面/色调：与首页橱窗的奶油白 UI 和谐统一 */
export const COVER_PRESETS: CoverPreset[] = [
  {
    id: 'STONE_WARM',
    label: '石板 · 暖窗光',
    surface:
      '一块浅灰米色天然石板，边缘微带自然肌理，放在浅橡木桌上；石板作为主承载面，台面四周留出干净空间。',
    background:
      '暖米色石灰墙，轻微失焦；左上角有柔和自然窗光，背景干净、不抢主体。',
    props:
      '米色亚麻餐布一角（仅在画面边缘自然垂落）；如需要盛放内脏、谷物、油或小颗浆果，使用同色系哑光小粗陶碗/小碟，严禁出现任何空碗或多余空餐具',
    tone: '暖中性、真实、低饱和背景，食材本色鲜亮通透；高光偏暖、阴影偏冷。',
  },
  {
    id: 'MARBLE_COOL',
    label: '大理石 · 冷调',
    surface:
      '一块白色卡拉拉大理石板，带浅灰细纹，放在素白台面上；石板作为主承载面，四周留白通透。',
    background:
      '浅灰白微水泥墙，轻微失焦；柔和漫射自然日光，背景干净极简。',
    props:
      '素白亚麻餐布一角（仅在边缘微露）；如需要盛放内脏、谷物、油或小颗浆果，使用极简白瓷小碗/小碟，严禁出现任何空碗或多余空餐具',
    tone: '冷调明亮、干净高级，食材本色清透鲜活；阴影柔和、对比克制。',
  },
  {
    id: 'OAK_CREAM',
    label: '橡木 · 奶油调',
    surface:
      '一块浅色原木橡木板，木纹细腻、颜色浅暖不发黄，放在奶油色台面上；木板四周留出安静负空间。',
    background: '奶油色灰泥墙，轻微失焦；柔和暖窗光从左上角斜射进来。',
    props:
      '米白亚麻布一角（轻搭边缘）；如需要盛放内脏、谷物、油或小颗浆果，使用温润手作粗陶小碗/小碟，严禁出现任何空碗或多余空餐具',
    tone: '奶油暖调、温润克制、低对比有杂志手作感；食材本色自然温暖。',
  },
];

/** 三套真正差异化的商业编辑摄影构图骨架 */
export const COVER_SKELETONS: CoverSkeleton[] = [
  {
    id: 'HERO_ARC',
    label: '斜拍餐桌',
    camera:
      '斜上方 45–50° 拍摄，50mm 镜头，f/3.5，焦点锁定前景主料，浅景深；台面占画面下方约三分之二，背景占上方约三分之一；有真实空间透视，不是正俯拍 90°。',
    guide:
      '主料作为视觉主角放在前景中央偏左，整块/大块，占最大视觉面积；精选配角在主料右侧与后方错落排成松散弧形，各自成组、留出清晰空隙；装碗的内脏或谷物放在侧后方平衡构图，四周留白不拥挤。',
  },
  {
    id: 'EDITORIAL_OVERHEAD',
    label: '极简俯拍',
    camera:
      '高角度 72–78° 微斜俯拍（保留微妙立体透视与柔和侧向长影，不是死板平光标本图），50mm 镜头，f/4.5，整体清透锐利；台面占画面主体，边缘保留安静负空间。',
    guide:
      '北欧高端美食杂志式极简留白陈列：主料位于视觉重心偏左下方，其余精选配角按冷暖色彩分区舒展排开，组与组之间留出明显呼吸间距；装碗的内脏或谷物点缀于对角平衡画面，整体克制高级。',
  },
  {
    id: 'CLOSEUP_DEPTH',
    label: '主料特写',
    camera:
      '低角度 30–35° 近景特写拍摄，85mm 镜头，f/2.8 浅景深，锐利焦点落在前景主料的鲜嫩纹理与自然水光上，后景配角与背景柔和虚化，富有电影感与食欲。',
    guide:
      '前景突出主料最诱人的自然肌理与厚实块面；两三样色彩鲜明的精选配角在主料侧边自然陪衬；内脏小碗和谷物小碟退居后景焦外作为层次呼应，画面简洁聚焦，绝不摊大饼。',
  },
];

export function getCoverPreset(id: CoverPresetId): CoverPreset {
  return COVER_PRESETS.find((preset) => preset.id === id) ?? COVER_PRESETS[0];
}

export function getCoverSkeleton(id: CoverSkeletonId): CoverSkeleton {
  return (
    COVER_SKELETONS.find((skeleton) => skeleton.id === id) ?? COVER_SKELETONS[0]
  );
}

export interface CoverVariant {
  preset: CoverPresetId;
  skeleton: CoverSkeletonId;
}

export function variantKey(variant: CoverVariant): string {
  return `${variant.preset}:${variant.skeleton}`;
}

/**
 * 抽 N 个互不相同的「预设 × 构图骨架」组合。
 * 当 N=3 时保证 3 套预设各不相同且 3 套构图骨架各不相同，同时优先避开近期已用组合。
 */
export const MAX_COVER_VARIANTS = 3;

export function pickCoverVariants(
  count: number,
  recentKeys: string[] = [],
  random: () => number = Math.random,
): CoverVariant[] {
  const all: CoverVariant[] = [];
  for (const preset of COVER_PRESETS) {
    for (const skeleton of COVER_SKELETONS) {
      all.push({ preset: preset.id, skeleton: skeleton.id });
    }
  }

  const wanted = Math.max(
    1,
    Math.min(MAX_COVER_VARIANTS, Math.round(Number(count) || 1)),
  );

  const shuffle = <T>(list: T[]): T[] => {
    const copy = [...list];
    for (let i = copy.length - 1; i > 0; i -= 1) {
      const j = Math.floor(random() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
  };

  const recent = new Set(recentKeys);
  const fresh = all.filter((variant) => !recent.has(variantKey(variant)));
  const pool = fresh.length >= wanted ? fresh : all;

  const picked: CoverVariant[] = [];
  const usedPresets = new Set<string>();
  const usedSkeletons = new Set<string>();

  // 第一轮：优先做到预设不重、构图骨架也不重
  for (const preset of shuffle(COVER_PRESETS.map((item) => item.id))) {
    if (picked.length >= wanted) break;
    const options = shuffle(
      pool.filter(
        (item) => item.preset === preset && !usedSkeletons.has(item.skeleton),
      ),
    );
    const candidate = options[0];
    if (candidate) {
      picked.push(candidate);
      usedPresets.add(candidate.preset);
      usedSkeletons.add(candidate.skeleton);
    }
  }

  // 第二轮：如果近期去重导致个别骨架未凑齐，从全量里补足预设与骨架均不重的组合
  if (picked.length < wanted) {
    for (const preset of shuffle(COVER_PRESETS.map((item) => item.id))) {
      if (picked.length >= wanted) break;
      if (usedPresets.has(preset)) continue;
      const options = shuffle(
        all.filter(
          (item) =>
            item.preset === preset &&
            !usedSkeletons.has(item.skeleton) &&
            !picked.some((p) => variantKey(p) === variantKey(item)),
        ),
      );
      const candidate = options[0];
      if (candidate) {
        picked.push(candidate);
        usedPresets.add(candidate.preset);
        usedSkeletons.add(candidate.skeleton);
      }
    }
  }

  // 兜底：极端情况下补齐数量
  if (picked.length < wanted) {
    const rest = shuffle(
      all.filter(
        (variant) =>
          !picked.some((item) => variantKey(item) === variantKey(variant)),
      ),
    );
    picked.push(...rest.slice(0, wanted - picked.length));
  }

  return picked;
}

/** 固定文案：默认斜拍机位规则（导出供测试/兼容引用） */
export const COVER_CAMERA_RULE = COVER_SKELETONS[0].camera;

export const COVER_SAFE_AREA_RULE =
  '所有食材和器皿都完整落在画面内，四边留出充足呼吸空间，不要被画面边缘裁切；画面克制留白，绝不塞满。';

export const COVER_LIGHT_RULE =
  '自然窗光从左上角斜照进来，柔和但有方向性，向右下投出长而软的阴影；高光偏暖、阴影偏冷；不要均匀平光、不要硬闪光。';

export const COVER_NEGATIVE_RULE =
  '画面中严禁出现任何文字、字母、数字、标签、LOGO、水印、包装袋、补剂瓶、人手；严禁出现任何空碗、空碟或无用途的多余餐具；严禁把鱼排和鱼头拼在一起或出现生物畸形食材；不要熟食、煎烤痕迹、肉糜/肉末、切碎的小丁、血水、黏液、灰色影棚背景；不要添加清单以外的额外食材；不要重复堆砌同类食材。';

/** 视觉导演上限：封面最多精选 7 种核心上镜食材（1 主角 + 最多 6 配角），告别摊大饼 */
export const MAX_COVER_INGREDIENTS = 7;

const PROTEIN_PATTERN =
  /(肉|鸡|鸭|牛|羊|猪|兔|鹿|鹅|鸽|火鸡|鱼|虾|蟹|贝|心|肝|胗|蛋|三文鱼|青口|生蚝|鱿鱼|鹌鹑)/;
const ORGAN_PATTERN = /(肝|心|胗|肾|腰子|脾|肺|肚|脑|肠)/;
const GRAIN_PATTERN = /(米|麦|燕麦|糙米|小米|藜麦|高粱|玉米|薏米)/;
const OIL_PATTERN = /油/;
const SALT_PATTERN = /盐/;
const EGG_PATTERN = /蛋/;
const MINOR_SEASONING_PATTERN = /(油|盐|籽|芝麻|仁|粉)/;

/** 大型鱼 / 鱼排类：封面一律画厚切带皮鱼排，绝不画鱼头（彻底消灭“鱼柳接鱼头”） */
const LARGE_FISH_PATTERN =
  /(三文鱼|鲑鱼|鳕鱼|金枪鱼|龙利鱼|巴沙鱼|马鲛鱼|鲈鱼|鲷鱼|比目鱼|鲅鱼|鱼排|鱼片|鱼柳)/;

/** 小型整鱼：自然形态适合整条银皮小鱼呈现 */
const SMALL_WHOLE_FISH_PATTERN =
  /(沙丁鱼|秋刀鱼|青花鱼|鲭鱼|多春鱼|小银鱼|鳀鱼|柳叶鱼)/;

const SMALL_CUT_PATTERN =
  /(打碎|切碎|切丁|切末|切小朵|绞肉|绞碎|肉糜|肉末|打粉|磨粉|成泥|泥状|小丁|小块|切小块)/;

/** 封面不画的预处理整词 */
const HIDDEN_FORM_TOKENS = new Set([
  '生',
  '熟',
  '干',
  '生重',
  '熟重',
  '干重',
  '煮熟',
  '蒸熟',
  '煮熟后称重',
  '烤',
  '煎',
  '炸',
  '炒',
  '焯',
  '煮',
  '打碎',
  '切碎',
  '切丁',
  '切末',
  '切小朵',
  '切小块',
  '绞',
  '绞肉',
  '绞碎',
  '打粉',
  '磨粉',
  '成泥',
  '泥状',
  '肉糜',
  '肉末',
  '小丁',
  '小块',
  '搅拌',
  '充分搅拌',
  '混合',
  '打浆',
  '破壁',
  '去皮',
  '去骨',
  '去油',
  '去壳',
  '去瓤',
  '去蒂',
  '去筋',
  '去膜',
  '去刺',
  '去腮',
  '去内脏',
  '去头',
  '去尾',
]);

const FORM_SEPARATOR = /[\/、，,;；]+/;

function normalizeName(name: unknown): string {
  return String(name ?? '').trim();
}

function isProtein(name: string): boolean {
  return PROTEIN_PATTERN.test(name);
}

function isOrgan(name: string): boolean {
  return ORGAN_PATTERN.test(name);
}

function isGrain(name: string): boolean {
  return GRAIN_PATTERN.test(name);
}

function isLargeFish(name: string): boolean {
  return LARGE_FISH_PATTERN.test(name);
}

function isSmallWholeFish(name: string): boolean {
  return SMALL_WHOLE_FISH_PATTERN.test(name);
}

function isMinorSeasoning(item: RecipeCoverIngredient): boolean {
  const name = normalizeName(item.name);
  if (!MINOR_SEASONING_PATTERN.test(name)) return false;
  const ratio = Number(item.ratioPercent);
  return Number.isFinite(ratio) && ratio > 0 && ratio < 3;
}

/**
 * 选主角：优先占比最大的非内脏核心肉/鱼；如果没有再选含内脏蛋白；
 * 如果最大的整体是谷物且蛋白太小（<10%），就用整体最大。
 */
function pickHero(
  ingredients: RecipeCoverIngredient[],
): RecipeCoverIngredient {
  const top = ingredients[0];
  if (!top) {
    throw new Error('封面至少需要一种食材');
  }
  if (isProtein(top.name) && !isOrgan(top.name)) return top;
  const nonOrganProtein = ingredients.find(
    (item) =>
      isProtein(item.name) &&
      !isOrgan(item.name) &&
      Number(item.ratioPercent ?? 0) >= 10,
  );
  if (nonOrganProtein) return nonOrganProtein;
  if (isProtein(top.name)) return top;
  const protein = ingredients.find(
    (item) =>
      isProtein(item.name) && Number(item.ratioPercent ?? 0) >= 10,
  );
  return protein ?? top;
}

/**
 * 视觉导演选材（2026-12-07）：
 * 从完整配方里精选最多 `maxCount`（默认 7）种最具代表性与视觉层次的核心食材。
 *
 * 规则：
 *   1. 主角必选；
 *   2. 同类谷物最多上镜 1 种（避免小米/藜麦/糙米多堆糊在一起）；
 *   3. 同类内脏最多上镜 1 种（避免多碗深色生内脏抢镜）；
 *   4. 占比 <3% 的微量油/盐/籽/粉不硬塞进主木板；
 *   5. 食材总数本身很少（<= 4）时再温和回补，确保画面不单调。
 */
export function selectCoverIngredients(
  ingredients: RecipeCoverIngredient[],
  maxCount = MAX_COVER_INGREDIENTS,
): RecipeCoverIngredient[] {
  const deduped = new Map<string, RecipeCoverIngredient>();
  for (const item of ingredients) {
    const name = normalizeName(item?.name);
    if (!name) continue;
    const prev = deduped.get(name);
    if (
      !prev ||
      Number(item.ratioPercent ?? 0) > Number(prev.ratioPercent ?? 0)
    ) {
      deduped.set(name, { ...item, name });
    }
  }

  const sorted = [...deduped.values()].sort(
    (a, b) => Number(b.ratioPercent ?? 0) - Number(a.ratioPercent ?? 0),
  );
  if (sorted.length <= 1) return sorted;

  const limit = Math.max(1, Math.min(maxCount, sorted.length));
  const hero = pickHero(sorted);
  const selected: RecipeCoverIngredient[] = [hero];
  const selectedNames = new Set<string>([hero.name]);

  let grainCount = isGrain(hero.name) ? 1 : 0;
  let organCount = isOrgan(hero.name) ? 1 : 0;

  const rest = sorted.filter((item) => item.name !== hero.name);

  // 第一轮：按占比优选高视觉价值核心配角（同类谷物/内脏各限 1 种，微量油盐籽不硬塞）
  for (const item of rest) {
    if (selected.length >= limit) break;
    if (SALT_PATTERN.test(item.name)) continue;
    if (isMinorSeasoning(item)) continue;
    if (isGrain(item.name) && grainCount >= 1) continue;
    if (isOrgan(item.name) && organCount >= 1) continue;

    selected.push(item);
    selectedNames.add(item.name);
    if (isGrain(item.name)) grainCount += 1;
    if (isOrgan(item.name)) organCount += 1;
  }

  // 第二轮：如果配方种类很少（精选后不足 4 种），再适度补回被跳过项（不含纯盐，除非整体 <= 3）
  const minTarget = Math.min(4, limit);
  if (selected.length < minTarget) {
    for (const item of rest) {
      if (selected.length >= minTarget) break;
      if (selectedNames.has(item.name)) continue;
      if (SALT_PATTERN.test(item.name) && sorted.length > 3) continue;
      selected.push(item);
      selectedNames.add(item.name);
    }
  }

  return selected;
}

/** 去掉「打碎/切丁/绞肉」这类小切法，以及生/熟/干/煮/搅拌这类状态 */
function sanitizeForm(value: unknown): string {
  const text = String(value ?? '').trim();
  if (!text) return '';

  const parts = text
    .split(FORM_SEPARATOR)
    .map((part) => part.trim())
    .filter(Boolean);
  const kept = parts.filter(
    (part) => !HIDDEN_FORM_TOKENS.has(part) && !SMALL_CUT_PATTERN.test(part),
  );

  if (kept.length === parts.length) return text;
  return kept.join('、');
}

function fallbackForm(name: string): string {
  if (isGrain(name)) return '整粒装在哑光小陶碗里，颗粒分明';
  if (OIL_PATTERN.test(name)) return '装在透明迷你玻璃小瓶里';
  if (SALT_PATTERN.test(name)) return '迷你小碟里的少许白色海盐粒';
  if (EGG_PATTERN.test(name)) return '1–2 颗带壳整蛋';
  if (/虾仁/.test(name)) return '几只饱满完整鲜虾仁';
  if (/虾/.test(name)) return '几只带壳完整鲜虾';
  if (/蟹肉/.test(name)) return '整块洁白蟹肉';
  if (/蟹/.test(name)) return '带壳整只';
  if (/贝肉/.test(name)) return '几颗饱满贝肉';
  if (/贝/.test(name)) return '2–3 颗带壳完整贝类';
  if (/蓝莓|蔓越莓|覆盆子|树莓|草莓/.test(name))
    return '一小撮新鲜饱满浆果，轻散于一角或迷你小碟';
  if (/籽|仁|芝麻/.test(name)) return '迷你小碟里的一小撮整粒籽仁';
  if (/甘蓝|卷心菜|生菜|白菜/.test(name)) return '几片舒展完整的新鲜叶片';
  if (/芦笋/.test(name)) return '一小束嫩绿完整芦笋';
  if (/彩椒|甜椒|青椒|红椒/.test(name))
    return '1 颗完整或对半切开的鲜亮彩椒，体量克制不抢主料';
  if (/胡萝卜/.test(name)) return '1–2 根带绿蒂的新鲜胡萝卜或厚切粗段';
  if (/菠菜|青菜|油菜/.test(name)) return '一小把舒展嫩绿整片叶子';
  if (/南瓜|红薯|紫薯|土豆/.test(name)) return '1–2 瓣带皮厚切大块，色泽鲜亮';
  if (/西蓝花|西兰花|花菜/.test(name)) return '2–3 朵饱满完整花朵';
  if (/蘑菇|香菇|口蘑/.test(name)) return '2–3 颗大小匀称的完整鲜菇';
  if (/三文鱼|鲑鱼/.test(name))
    return '厚切带皮三文鱼排，切面橙粉色带清晰白色脂肪纹，无鱼头鱼尾';
  if (/鳕鱼/.test(name)) return '厚切雪白鳕鱼排，鱼肉纹理细腻，无鱼头鱼尾';
  if (isLargeFish(name)) return '厚切带皮整块鱼排，鱼肉紧实新鲜，无鱼头鱼尾';
  if (/青花鱼|鲭鱼/.test(name))
    return '整条完整青花鱼，银蓝色鱼皮带深色条纹，鱼身光滑完整';
  if (/沙丁鱼|多春鱼|小银鱼|鳀鱼|柳叶鱼/.test(name))
    return '2–3 条完整银皮小鱼，鱼身光滑完整';
  if (/秋刀鱼/.test(name)) return '1–2 条完整细长银灰秋刀鱼';
  if (/鱼/.test(name)) return '厚切带皮鲜鱼块，鱼肉新鲜紧实，无鱼头鱼尾';
  if (isOrgan(name))
    return '整块新鲜内脏，干净盛放在小陶碗里置于主料侧后方，表面微润无血水';
  if (isProtein(name)) return '一整块厚实鲜肉平放，纹理清晰、色泽自然鲜润';
  return '整块/大块，保持自然新鲜形态';
}

function resolveForm(
  item: RecipeCoverIngredient,
  forms: Record<string, string>,
  options: { hero: boolean },
): string {
  const name = normalizeName(item.name);
  // 不读 preparationMethod，只用食材名称 + 文本模型写的形态说明
  let form = sanitizeForm(forms[name]) || fallbackForm(name);

  // 谷物写成「粉」时改回整粒
  if (isGrain(name) && /粉/.test(form)) {
    form = '整粒装在哑光小陶碗里，颗粒分明';
  }

  // 大型鱼硬性防穿帮：严禁出现「整条/鱼头」，强制为厚切带皮鱼排（彻底杜绝“鱼柳长鱼头”）
  if (isLargeFish(name)) {
    if (/(整条|鱼头|鱼尾完整|带头)/.test(form)) {
      form = fallbackForm(name);
    } else if (!/(无鱼头|不画鱼头)/.test(form)) {
      const textureHint = /三文鱼|鲑鱼/.test(name) && !/橙粉|脂肪纹/.test(form)
        ? '，切面橙粉色带白色脂肪纹'
        : '';
      form = `${form}${textureHint}，只画厚切鱼排、不画鱼头`;
    }
  } else if (isSmallWholeFish(name)) {
    // 小型整鱼补足银皮外观，避免画成三文鱼肉色
    if (/青花鱼|鲭鱼/.test(name) && !/银蓝|条纹/.test(form)) {
      form = `${form}，银蓝色鱼皮带深色条纹`;
    }
  }

  // 内脏硬性体面处理：一律装入小陶碗置于侧后方，不裸露紧贴水果蔬菜
  if (isOrgan(name) && !/(碗|碟)/.test(form)) {
    form = `${form}，干净盛放在小陶碗里置于主料侧后方，无血水`;
  }

  if (
    options.hero &&
    !isGrain(name) &&
    !OIL_PATTERN.test(name) &&
    !SALT_PATTERN.test(name) &&
    !isLargeFish(name) &&
    !/(整块|大块|整条|整颗|整片|厚切)/.test(form)
  ) {
    form = `${form}；整块/大块，不要切片或切碎`;
  }

  return form;
}

/** 用量分档：不写百分比，避免模型把数字画进画面 */
function amountHint(
  index: number,
  total: number,
  ratio: number | null | undefined,
): string {
  if (total <= 2) return '体量按主次分配';
  if (!Number.isFinite(Number(ratio))) return '体量按主次分配';
  const rank = index + 1;
  const largeCut = Math.ceil(total * 0.4);
  const smallCut = total - Math.ceil(total * 0.28) + 1;
  if (rank === 1) return '主角，视觉体量最大';
  if (rank <= largeCut) return '重要配角，体量明显小于主料';
  if (rank >= smallCut) return '轻巧点缀，小份精致';
  return '中等配角，比例克制';
}

/** 补剂只保留高颜值天然形态，且仅在食品种类极少时克制点缀 1 个，不再堆满白色粉末碟 */
function describeAppealingSupplement(name: string): string | null {
  const value = normalizeName(name);
  if (/鱼油|亚麻籽油|椰子油|橄榄油|油/.test(value))
    return '一迷你小玻璃瓶琥珀色营养油';
  if (/海藻|螺旋藻|绿贻贝/.test(value)) return '一迷你小碟深绿色天然藻粉';
  return null;
}

function buildSupplementLine(
  supplements: RecipeCoverSupplement[] | undefined,
  featuredFoodCount: number,
): string {
  // 当主画面已有 5 种以上新鲜食材时，不再额外堆放补剂粉末碟，保证画面高级清爽
  if (featuredFoodCount >= 5) return '';

  const picks = [...(supplements ?? [])]
    .filter((item) => normalizeName(item.name))
    .sort(
      (a, b) =>
        Number(b.weightG ?? b.ratioPercent ?? 0) -
        Number(a.weightG ?? a.ratioPercent ?? 0),
    );

  for (const item of picks) {
    const desc = describeAppealingSupplement(item.name);
    if (desc) {
      return `自然点缀：画面后方边缘轻放 1 处（${desc}），只表现天然形态，不要品牌包装、不要标签、不要文字。`;
    }
  }
  return '';
}

export interface BuildCoverPromptInput {
  /** 食材清单（内部会先经视觉导演精选到最多 7 种核心上镜食材） */
  ingredients: RecipeCoverIngredient[];
  /** 补剂：仅在食品种类极少时点缀 1 处高颜值天然形态，不堆白粉碟 */
  supplements?: RecipeCoverSupplement[];
  /** 名称 → 形态说明（文本模型写的；缺失时按名称给自然形态） */
  forms: Record<string, string>;
  preset: CoverPreset;
  skeleton: CoverSkeleton;
  /** 可选：视觉质检未通过时附带的定向纠错指令 */
  fixInstruction?: string;
}

/**
 * 拼最终生图提示词。
 * 顺序：品牌基调 → 精选清单 → 主料 → 配角 → 可选点缀 → 器皿风格 → 台面/背景 → 构图摆法 → 机位 → 光线 → 色调 → 安全区 → 生鲜规则 → 负面 → 质感 → 纠错指令。
 */
export function buildCoverPrompt(input: BuildCoverPromptInput): string {
  const curated = selectCoverIngredients(input.ingredients);
  if (curated.length === 0) return '';

  const hero = curated[0];
  const heroName = hero.name;
  const main = curated.slice(1);
  const names = curated.map((item) => item.name);

  const inventory = `画面中必须且只能出现以下 ${names.length} 种精选核心食材，严禁添加清单以外的任何食材：${names.join(
    '、',
  )}。`;

  const heroForm = resolveForm(hero, input.forms, { hero: true });
  const heroCutRule =
    isGrain(heroName) ||
    OIL_PATTERN.test(heroName) ||
    SALT_PATTERN.test(heroName) ||
    EGG_PATTERN.test(heroName) ||
    isLargeFish(heroName)
      ? ''
      : '；保持整块厚实、不要切碎';
  const heroLine = `主料（视觉绝对中心）：${heroName} — ${heroForm}。它是画面中面积最大、质感最诱人的核心主角${heroCutRule}。`;

  const mainLines = main.map((item, index) => {
    const form = resolveForm(item, input.forms, { hero: false });
    return `${index + 1}. ${item.name} — ${form}（${amountHint(
      index + 1,
      curated.length,
      item.ratioPercent,
    )}）`;
  });

  const supplementLine = buildSupplementLine(input.supplements, curated.length);
  const fixLine = String(input.fixInstruction ?? '').trim()
    ? `本次重画必须严格修正以下问题：${String(input.fixInstruction).trim()}。`
    : '';

  return [
    '一线高端鲜食狗粮品牌的商业美食杂志封面，超写实编辑静物摄影，审美克制高级、干净有食欲，不是菜市场陈列图，也不是原料目录图。',
    inventory,
    heroLine,
    mainLines.length
      ? `精选配角（各自成组、彼此留出明显呼吸间距，体量明显小于主料）：\n${mainLines.join(
          '\n',
        )}`
      : '',
    supplementLine,
    `器皿与布景：${input.preset.props}；不抢主体，不要品牌包装、不要补剂瓶、不要标签。`,
    `台面：${input.preset.surface}`,
    `背景：${input.preset.background}`,
    `摆法：${input.skeleton.guide}`,
    `机位：${input.skeleton.camera}`,
    COVER_LIGHT_RULE,
    `色调：${input.preset.tone}`,
    COVER_SAFE_AREA_RULE,
    '所有食材保持新鲜、原始、自然的商业美食造型：主肉整块厚实、大型鱼画厚切带皮鱼排（不画鱼头）、小型鱼才画整条、内脏装小陶碗置于侧后方且无血水、谷物整粒装小碗、蔬果整颗或大块厚切且体量克制；不要去皮碎切、不要肉糜、不要打泥、不要煮熟。',
    COVER_NEGATIVE_RULE,
    '真实自然纹理、鲜润微光、高级杂志胶片质感；不要过度磨皮、不要塑料假感。',
    fixLine,
  ]
    .filter(Boolean)
    .join('\n');
}
