import { BadRequestException, Injectable } from '@nestjs/common';

import { PrismaService } from '../../infrastructure/prisma.service';

/**
 * DeepSeek 的系统提示词默认值（2026-12-07 视觉导演升级版）
 *
 * 只让模型写「每样精选食材的高级商业造型形态」，不写摆位/台面/光线——
 * 那些由 `cover-style.ts` 的 3 预设 × 3 构图骨架统一控制，保证审美稳定、可回归。
 *
 * 关键纠偏：
 *  · 大型鱼（三文鱼/鳕鱼等）画厚切带皮鱼排、不画鱼头（彻底避免“鱼柳长鱼头”）；
 *  · 小型鱼（沙丁鱼/青花鱼/秋刀鱼）才画整条完整银皮小鱼；
 *  · 内脏（肝/心/胗）干净盛放在小陶碗中，不与水果蔬菜紧贴、无血水；
 *  · 蔬果控制体量（如 1–2 瓣南瓜、一小束芦笋、1 颗彩椒），不抢主肉风头。
 */
export const DEFAULT_RECIPE_COVER_PROMPT = [
  '你是高端鲜食狗粮品牌的商业食物造型师。',
  '',
  '先调用 get_recipe_ingredients 读取本次精选上镜的食材名称。',
  '',
  '不要看食谱里的预处理字段；只按食材名称写它在高端美食杂志封面里最自然、干净、有食欲的原始形态：',
  '· 红肉/禽肉：一整块厚实鲜肉平放，纹理清晰、色泽鲜润；',
  '· 大型鱼（三文鱼、鳕鱼、鲈鱼等）：厚切带皮鱼排，露出自然鱼肉纹理，不画鱼头；',
  '· 小型鱼（沙丁鱼、青花鱼、秋刀鱼等）：1–2 条完整银皮小鱼；',
  '· 内脏（肝、心、胗等）：整块干净盛放在小陶碗里，表面微润无血水；',
  '· 贝类/虾蟹：几只饱满整只（带壳或完整虾仁）；',
  '· 蛋：1–2 颗带壳整蛋；',
  '· 谷物：整粒装在哑光小陶碗里，颗粒分明；',
  '· 蔬菜/水果：整颗/一小束/1–2 瓣大块厚切，份量克制不抢主肉；',
  '· 25 字以内，具体、有画面感。',
  '',
  '不要写：去皮、去骨、去油、去壳、去瓤、去蒂、打碎、切碎、切丁、绞肉、打粉、搅拌、煮熟、蒸熟、煎、烤。',
  '不要写：摆放位置、台面、空碗、道具、光线、机位、色调、百分比，也不要写「不要出现」。',
  '',
  '输出格式：每行一条，用「｜」分隔，例如：',
  '牛霖｜一整块厚实鲜红牛肉平放，肌理清晰微润',
  '三文鱼｜厚切带皮三文鱼排，切面橙粉色带白色脂肪纹，不画鱼头',
  '牛肝｜整块干净盛放在小陶碗里，表面微润无血水',
  '南瓜｜2 瓣带皮厚切橙黄南瓜块',
  '小米｜整粒金黄小米装在小陶碗里，颗粒分明',
  '',
  '只输出这些行，不要标题、不要解释、不要空行。',
].join('\n');

const MAX_PROMPT_LENGTH = 6000;

/**
 * 旧默认提示词特征。
 * 线上 singleton 还存着这些时，视为「没被人改过」，自动回退到最新默认提示词——
 * 避免旧版「整条鱼（鱼头鱼尾完整）」把新版视觉导演规则抵消掉。
 */
const LEGACY_PROMPT_MARKERS = [
  'Put duck heart, duck gizzard and duck liver',
  'Broccoli is a tree-like green head',
  '你是一名顶尖的商业食物摄影师兼食物造型师，服务于一个高端鲜食狗粮品牌。',
  '把这些食材全部拍成一张顶尖杂志级的商业食物照片',
  // 2026-11-07 默认版
  '你是高端鲜食狗粮品牌的商业食物摄影师兼食物造型师。',
  '然后为每一种食材写一句「形态说明」',
  // 2026-11-18 中午过渡版
  '清理照做：去皮、去骨、去油、去壳、去瓤、去蒂可以写',
  // 2026-11-18 晚编辑摄影版（强行要求「整条鱼，鱼头鱼尾完整」，会和三文鱼肉色提示冲突）
  '· 鱼：整条鱼，鱼头鱼尾完整；',
];

@Injectable()
export class RecipeCoverConfigService {
  constructor(private readonly prisma: PrismaService) {}

  async getPromptTemplate(): Promise<string> {
    const row = await this.prisma.recipeCoverConfig.findUnique({
      where: { id: 'singleton' },
    });
    const stored = String(row?.promptTemplate ?? '').trim();
    if (!stored) return DEFAULT_RECIPE_COVER_PROMPT;
    if (LEGACY_PROMPT_MARKERS.some((marker) => stored.includes(marker))) {
      return DEFAULT_RECIPE_COVER_PROMPT;
    }
    return stored;
  }

  async updatePromptTemplate(
    input: { promptTemplate: string },
    userId?: string,
  ): Promise<{ promptTemplate: string }> {
    const promptTemplate = String(input?.promptTemplate ?? '').trim();
    if (!promptTemplate) {
      throw new BadRequestException('提示词不能为空');
    }
    if (promptTemplate.length > MAX_PROMPT_LENGTH) {
      throw new BadRequestException(
        `提示词不能超过${MAX_PROMPT_LENGTH}个字符`,
      );
    }

    const saved = await this.prisma.recipeCoverConfig.upsert({
      where: { id: 'singleton' },
      create: {
        id: 'singleton',
        promptTemplate,
        updatedBy: userId ?? null,
      },
      update: {
        promptTemplate,
        updatedBy: userId ?? null,
      },
    });

    return { promptTemplate: saved.promptTemplate };
  }
}
