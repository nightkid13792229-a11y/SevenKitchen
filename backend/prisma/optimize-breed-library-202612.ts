/**
 * 狗狗品种库完善与优化升级脚本（2026-12-30）
 *
 * 严格对应《狗狗品种库完善与优化执行方案》阶段 2：
 *   1. 新增「中华田园犬」
 *   2. 贵宾犬按 FCI/CKU 4 档重构（玩具 / 迷你 / 中型 / 巨型·标准 25kg），原标准贵宾下 >=18kg 狗狗归入巨型·标准
 *   3. 16 项参数纠偏与规范命名（柯基、卡迪根、法斗、柴犬、博美、土松、日本尖嘴犬、刚毛猎狐梗、贝灵顿梗、可卡犬、平滑猎狐梗、兰开夏跟脚犬、皮卡迪牧羊犬、克伦伯猎鹬犬、英国猎狐犬、德国刚毛指示犬）
 *   4. 补齐 3 个深胸细腰犬体况换算规则（意大利灰狗、阿扎瓦克犬、苏格兰猎鹿犬）
 *   5. 合并 9 组重复品种（含比利时马利诺斯(马犬)零档案迁移保留）
 *   6. 清理 15 个经国际名录核实无标准且 0 使用的错译/幻觉条目（删除前二次强校验 0 档案引用）
 *   7. 补全 25 个活跃零别名品种的别名 + 按真实建档量 Top 30 刷新常见品种标记
 *
 * 用法：
 *   npx ts-node -r tsconfig-paths/register prisma/optimize-breed-library-202612.ts          # 预演（只读）
 *   npx ts-node -r tsconfig-paths/register prisma/optimize-breed-library-202612.ts --apply  # 事务写入
 */

import { PrismaClient, DogSizeCategory, GrowthCurveType } from '@prisma/client';

const prisma = new PrismaClient();
const shouldApply = process.argv.includes('--apply');

const SIGHTHOUND_BCS_MAP = [4, 5, 6, 7, 9];

function mergeAliases(canonicalName: string, existing: string[], incoming: string[]): string[] {
  const result: string[] = [];
  const seen = new Set<string>();
  const canonicalKey = canonicalName.trim().toLocaleLowerCase();

  for (const raw of [...existing, ...incoming]) {
    const val = raw.trim();
    if (!val) continue;
    const key = val.toLocaleLowerCase();
    if (key === canonicalKey || seen.has(key)) continue;
    seen.add(key);
    result.push(val);
  }
  return result;
}

interface BreedPatch {
  fromName: string;
  toName?: string;
  sizeCategory?: DogSizeCategory;
  growthCurveType?: GrowthCurveType;
  adultAgeMonths?: number;
  seniorAgeYears?: number;
  averageAdultWeightKg?: number;
  addAliases?: string[];
  bcsScoreMap?: number[];
  reason: string;
}

const BREED_PATCHES: BreedPatch[] = [
  // ---- 贵宾犬 4 档重构（巨型先改名，再改标准为中型，避免名称碰撞）----
  {
    fromName: '贵宾犬（巨型）',
    toName: '贵宾犬（巨型 / 标准）',
    sizeCategory: DogSizeCategory.LARGE,
    adultAgeMonths: 18,
    seniorAgeYears: 8,
    averageAdultWeightKg: 25.0,
    addAliases: ['巨贵', '巨型贵宾犬', '标准贵宾犬', '大贵宾', '贵宾犬', '巨型贵宾'],
    reason: 'FCI/CKU 4 档重构：国内巨贵即国际标准贵宾，理想体态中位 25kg',
  },
  {
    fromName: '贵宾犬（标准）',
    toName: '贵宾犬（中型）',
    sizeCategory: DogSizeCategory.MEDIUM,
    adultAgeMonths: 12,
    seniorAgeYears: 10,
    averageAdultWeightKg: 11.0,
    addAliases: ['中型贵宾犬', '中体泰迪', '中体贵宾', '贵宾犬'],
    reason: 'FCI/CKU 4 档重构：转型中型贵宾，避免原 76 只小泰迪被标成巨型',
  },
  {
    fromName: '贵宾犬（小型）',
    toName: '贵宾犬（迷你）',
    sizeCategory: DogSizeCategory.SMALL,
    adultAgeMonths: 10,
    seniorAgeYears: 11,
    averageAdultWeightKg: 5.5,
    addAliases: ['泰迪', '迷你贵宾犬', '小型贵宾犬', '贵宾犬', '迷你贵宾', '迷你泰迪'],
    reason: 'FCI/CKU 4 档重构：规范命名为迷你贵宾',
  },
  {
    fromName: '贵宾犬（玩具）',
    sizeCategory: DogSizeCategory.SMALL,
    adultAgeMonths: 10,
    seniorAgeYears: 11,
    averageAdultWeightKg: 2.8,
    addAliases: ['泰迪', '泰迪犬', '玩具贵宾犬', '玩具泰迪', '贵宾犬'],
    reason: 'FCI/CKU 4 档重构：微调参考体重与别名',
  },

  // ---- 临界犬种与国内实测参数纠偏 ----
  {
    fromName: '柯基',
    sizeCategory: DogSizeCategory.MEDIUM,
    adultAgeMonths: 12,
    seniorAgeYears: 10,
    averageAdultWeightKg: 12.5,
    reason: '理想体态中位 12.5kg，87% >= 10kg，老板确认改中型',
  },
  {
    fromName: '卡迪根威尔士柯基',
    sizeCategory: DogSizeCategory.MEDIUM,
    adultAgeMonths: 12,
    seniorAgeYears: 10,
    averageAdultWeightKg: 12.0,
    reason: '理想体态中位 12.0kg，与柯基同步改中型',
  },
  {
    fromName: '法国斗牛犬',
    sizeCategory: DogSizeCategory.MEDIUM,
    adultAgeMonths: 12,
    seniorAgeYears: 10,
    averageAdultWeightKg: 11.5,
    reason: '理想体态中位 11.3kg，短鼻犬寿命短，10 岁进老年更科学',
  },
  {
    fromName: '柴犬',
    sizeCategory: DogSizeCategory.SMALL,
    adultAgeMonths: 10,
    seniorAgeYears: 11,
    averageAdultWeightKg: 9.5,
    reason: '消除体型(小型)与年龄(12月/10岁)自相矛盾；理想体态 9.5kg、长寿犬种',
  },
  {
    fromName: '博美',
    averageAdultWeightKg: 3.8,
    reason: '理想体态实测中位 4.0kg，微调幼犬参考成年体重',
  },
  {
    fromName: '中国本土松狮犬',
    seniorAgeYears: 10,
    averageAdultWeightKg: 15.0,
    reason: '修正误用巨型犬 7 岁老年标准；理想体态实测中位 15.0kg',
  },
  {
    fromName: '日本尖嘴犬',
    averageAdultWeightKg: 8.0,
    reason: '原 3.6kg 严重偏低，FCI 标准 5-10kg，校准为 8.0kg',
  },
  {
    fromName: '刚毛猎狐梗',
    sizeCategory: DogSizeCategory.SMALL,
    adultAgeMonths: 10,
    seniorAgeYears: 11,
    averageAdultWeightKg: 8.0,
    reason: '修正严重错误的 8 岁老年年龄与 12 月成年月龄',
  },
  {
    fromName: '贝灵顿梗',
    sizeCategory: DogSizeCategory.SMALL,
    adultAgeMonths: 10,
    seniorAgeYears: 11,
    averageAdultWeightKg: 9.1,
    reason: '标准与实测中位 8.9-9.1kg，归回小型梗犬',
  },
  {
    fromName: '可卡犬',
    toName: '可卡犬（通用）',
    addAliases: ['可卡', '可卡犬', '可卡猎犬'],
    reason: '避免与美国/英国可卡犬混淆，保留历史 78 只老档案不强并',
  },
  {
    fromName: '福克斯梗(平滑)',
    toName: '平滑猎狐梗',
    addAliases: ['福克斯梗(平滑)', '短毛猎狐梗', '平滑福克斯梗'],
    reason: '统一全角规范命名，与刚毛猎狐梗成对',
  },
  {
    fromName: '兰开斯顿赫勒犬',
    toName: '兰开夏跟脚犬',
    sizeCategory: DogSizeCategory.SMALL,
    adultAgeMonths: 10,
    seniorAgeYears: 11,
    averageAdultWeightKg: 6.5,
    addAliases: ['兰开斯顿赫勒犬', 'Lancashire Heeler'],
    reason: 'AKC/FCI 正式品种，修正错译与 3 倍体重错误',
  },
  {
    fromName: '皮卡迪牧羊犬',
    sizeCategory: DogSizeCategory.LARGE,
    adultAgeMonths: 18,
    seniorAgeYears: 8,
    averageAdultWeightKg: 27.0,
    addAliases: ['Berger Picard'],
    reason: 'AKC/FCI 正式品种，原 7.3kg 小型严重错误',
  },
  {
    fromName: '克伦伯猎鹬犬',
    sizeCategory: DogSizeCategory.LARGE,
    adultAgeMonths: 18,
    seniorAgeYears: 8,
    averageAdultWeightKg: 30.0,
    addAliases: ['Clumber Spaniel'],
    reason: 'AKC/FCI 正式品种，原 13.6kg 中型严重偏低',
  },
  {
    fromName: '英国猎狐犬',
    sizeCategory: DogSizeCategory.LARGE,
    adultAgeMonths: 18,
    seniorAgeYears: 8,
    averageAdultWeightKg: 31.8,
    reason: '31.8kg 超出中型上限，归回大型犬标准',
  },
  {
    fromName: '德国刚毛指示犬',
    sizeCategory: DogSizeCategory.LARGE,
    adultAgeMonths: 18,
    seniorAgeYears: 8,
    averageAdultWeightKg: 29.5,
    reason: '29.5kg 超出中型上限，归回大型犬标准',
  },
  // ---- 质量复查补齐的 6 个体型/体重边界纠偏 ----
  {
    fromName: '松狮犬',
    sizeCategory: DogSizeCategory.MEDIUM,
    adultAgeMonths: 12,
    seniorAgeYears: 10,
    averageAdultWeightKg: 22.0,
    reason: '线上 8 只实测 7/8 在 12-23.2kg（中位约 18-20kg），保留中型并将参考体重由 27.2kg 校准为 22.0kg',
  },
  {
    fromName: '巴塞特格里芬旺代犬',
    sizeCategory: DogSizeCategory.MEDIUM,
    adultAgeMonths: 12,
    seniorAgeYears: 10,
    averageAdultWeightKg: 14.1,
    reason: 'FCI/AKC 体重 11-18kg 属中型，修正原小型与 14.1kg 矛盾（0 只档案）',
  },
  {
    fromName: '指示犬',
    sizeCategory: DogSizeCategory.LARGE,
    adultAgeMonths: 18,
    seniorAgeYears: 8,
    averageAdultWeightKg: 27.2,
    reason: '27.2kg 超出中型上限，归回大型犬标准（0 只档案）',
  },
  {
    fromName: '美国猎狐犬',
    sizeCategory: DogSizeCategory.LARGE,
    adultAgeMonths: 18,
    seniorAgeYears: 8,
    averageAdultWeightKg: 27.2,
    reason: '27.2kg 超出中型上限，归回大型犬标准（0 只档案）',
  },
  {
    fromName: '蒙古猎犬',
    sizeCategory: DogSizeCategory.LARGE,
    adultAgeMonths: 18,
    seniorAgeYears: 8,
    averageAdultWeightKg: 27.2,
    reason: '27.2kg 超出中型上限，归回大型犬标准（0 只档案）',
  },
  {
    fromName: '阿彭策尔山地犬',
    sizeCategory: DogSizeCategory.LARGE,
    adultAgeMonths: 18,
    seniorAgeYears: 8,
    averageAdultWeightKg: 27.2,
    reason: '27.2kg 超出中型上限，归回大型犬标准（0 只档案）',
  },

  // ---- 深胸细腰犬体况换算补齐（新增 3 个）----
  {
    fromName: '意大利灰狗',
    bcsScoreMap: SIGHTHOUND_BCS_MAP,
    reason: '典型深胸细腰视觉猎犬（线上已有 9 只），补齐防误判体况换算',
  },
  {
    fromName: '阿扎瓦克犬',
    bcsScoreMap: SIGHTHOUND_BCS_MAP,
    reason: '典型深胸细腰视觉猎犬，补齐防误判体况换算',
  },
  {
    fromName: '苏格兰猎鹿犬',
    bcsScoreMap: SIGHTHOUND_BCS_MAP,
    reason: '典型深胸细腰视觉猎犬，补齐防误判体况换算',
  },

  // ---- 马犬规范命名（原地改名，零档案迁移）----
  {
    fromName: '比利时马利诺斯',
    toName: '比利时马利诺斯（马犬）',
    addAliases: ['马犬', '比利时牧羊犬', '比利时马里努阿犬', '马里努阿犬', '比利时牧羊犬马里努阿型', '比利时马利诺斯'],
    reason: '保留马犬 3 只档案不迁移，同时承接比利时牧羊犬泛称与马犬俗称',
  },
];

// 9 组重复品种合并（source 删除并把别名+可能挂靠的档案并入 target）
const DUPLICATE_MERGES: Array<{ sourceName: string; targetName: string; extraAliases: string[] }> = [
  { sourceName: '波密犬', targetName: '博美', extraAliases: ['波密犬'] },
  { sourceName: '谢德兰牧羊犬', targetName: '喜乐蒂', extraAliases: ['谢德兰牧羊犬', '喜乐蒂牧羊犬', '喜乐蒂犬'] },
  { sourceName: '福克斯梗(刚毛)', targetName: '刚毛猎狐梗', extraAliases: ['福克斯梗(刚毛)', '刚毛福克斯梗', '猎狐梗', '福克斯梗'] },
  { sourceName: '伯灵顿梗', targetName: '贝灵顿梗', extraAliases: ['伯灵顿梗', '小绵羊犬'] },
  { sourceName: '罗威士梗', targetName: '诺维奇梗', extraAliases: ['罗威士梗', '诺维奇', 'Norwich Terrier'] },
  { sourceName: '比利时牧羊犬', targetName: '比利时马利诺斯（马犬）', extraAliases: ['比利时牧羊犬', '马犬', '马里努阿犬'] },
  { sourceName: '刚果犬', targetName: '巴仙吉犬', extraAliases: ['刚果犬'] },
  { sourceName: '爱尔兰塞特犬', targetName: '爱尔兰雪达犬', extraAliases: ['爱尔兰塞特犬', '爱尔兰红雪达'] },
  { sourceName: '戈登塞特犬', targetName: '戈登雪达犬', extraAliases: ['戈登塞特犬'] },
];

// 15 个经 FCI/AKC 核实无标准且 0 使用的错译/幻觉条目
const HALLUCINATED_BREED_NAMES = [
  '波米特',
  '万达犬',
  '卡斯提犬',
  '图利犬',
  '圣于斯犬',
  '奥弗涅梗',
  '比利牛斯梗',
  '巴比松犬',
  '布洛泰梗',
  '贝里牧羊犬',
  '提洛尔梗',
  '兰开斯特激飞猎犬',
  '瑞士卷毛犬',
  '瑞典猎鹿犬',
  '黑棕梗',
];

// 补全 25 个活跃零别名品种及高频检索别称
const ACTIVE_BREED_ALIASES: Record<string, string[]> = {
  '喜乐蒂': ['喜乐蒂牧羊犬', '喜乐蒂犬', '谢德兰牧羊犬', 'Sheltie'],
  '杰克罗素梗': ['杰克罗素', '杰克罗素犬', 'Jack Russell'],
  '刚毛猎狐梗': ['猎狐梗', '刚毛福克斯梗', '福克斯梗', 'Wire Fox Terrier'],
  '万能梗': ['万能梗犬', '艾尔谷梗', 'Airedale Terrier'],
  '苏格兰梗': ['苏梗', '苏格兰梗犬', 'Scottish Terrier'],
  '诺维奇梗': ['诺维奇', '罗威士梗', 'Norwich Terrier'],
  '美国斯塔福郡梗': ['美斯塔', '美国斯塔福', '美斯', 'AmStaff'],
  '白色瑞士牧羊犬': ['瑞牧', '白瑞牧', '瑞士白色牧羊犬', 'White Swiss Shepherd'],
  '魏玛猎犬': ['威玛犬', '魏玛犬', '威玛猎犬', 'Weimaraner'],
  '英国可卡犬': ['英卡', '英国可卡', '英卡犬', 'English Cocker'],
  '丝毛梗': ['澳大利亚丝毛梗', '丝毛犬', 'Silky Terrier'],
  '拉萨犬': ['拉萨狮子犬', '拉萨阿普索犬', 'Lhasa Apso'],
  '美国斗牛梗': ['比特犬', '美国比特斗牛梗', 'Pitbull'],
  '萨路基猎犬': ['萨路基', '波斯灵缇', 'Saluki'],
  '细犬': ['中国细犬', '山东细犬', '陕西细犬', '细狗'],
  '高加索': ['高加索犬', '高加索牧羊犬'],
  '威尔士激飞猎犬': ['威尔士史宾格', '威尔士史宾格犬'],
  '牛头梗': ['牛头梗犬', '贱狗', 'Bull Terrier'],
  '法国狼犬': ['博塞隆犬', '博塞隆牧羊犬', 'Beauceron'],
  '澳大利亚牧牛犬': ['澳洲牧牛犬', '昆士兰赫勒犬', '蓝赫勒'],
  '威尔士梗': ['威尔士梗犬', 'Welsh Terrier'],
  '斯塔福郡斗牛梗': ['英国斯塔福', '英斯塔', '斯塔福', 'Staffy'],
  '田野猎犬': ['Field Spaniel'],
  '英国猎狐犬': ['English Foxhound'],
  '美国可卡犬': ['美卡', '美国可卡', '美卡犬', 'American Cocker'],
  '可卡犬（通用）': ['可卡', '可卡犬', '可卡猎犬'],
  '查理王小猎犬': ['查理王', '骑士查理王小猎犬', '骑士查理王', 'Cavalier'],
  '雪纳瑞（迷你）': ['雪纳瑞', '小型雪纳瑞', '迷你雪纳瑞', '小雪'],
  '雪纳瑞（标准）': ['雪纳瑞', '标准雪纳瑞', '标雪'],
  '雪纳瑞（巨型）': ['雪纳瑞', '巨型雪纳瑞', '巨雪'],
};

async function main() {
  console.log(
    shouldApply
      ? '=== [APPLY] 开始执行品种库完善与优化 ==='
      : '=== [DRY-RUN] 品种库完善与优化预演（不会写入数据库）===',
  );

  const beforeCount = await prisma.dogBreed.count();
  console.log(`当前品种总数：${beforeCount}`);

  // 预检查：原「贵宾犬（标准）」下 >= 18kg 的大型贵宾
  const stdPoodle = await prisma.dogBreed.findFirst({
    where: { name: { in: ['贵宾犬（标准）', '贵宾犬（中型）'] } },
  });
  const giantPoodle = await prisma.dogBreed.findFirst({
    where: { name: { in: ['贵宾犬（巨型）', '贵宾犬（巨型 / 标准）'] } },
  });

  const heavyStdPoodles =
    stdPoodle && stdPoodle.name === '贵宾犬（标准）'
      ? await prisma.dog.findMany({
          where: {
            breedId: stdPoodle.id,
            currentWeightKg: { gte: 18 },
          },
          select: { id: true, name: true, currentWeightKg: true },
        })
      : [];

  console.log(
    `\n[预检] 原「贵宾犬（标准）」下体重 >= 18kg 将迁入「贵宾犬（巨型 / 标准）」的狗狗：${heavyStdPoodles.length} 只`,
  );
  for (const d of heavyStdPoodles) {
    console.log(`  - ${d.name} (${d.currentWeightKg}kg)`);
  }

  // 预检查：15 个待清理噪音条目的实际引用数
  const hallucinatedRows = await prisma.dogBreed.findMany({
    where: { name: { in: HALLUCINATED_BREED_NAMES } },
  });
  const safeToDeleteIds: string[] = [];
  console.log(`\n[预检] 待清理错译/幻觉条目：找到 ${hallucinatedRows.length} 个`);
  for (const row of hallucinatedRows) {
    const cnt = await prisma.dog.count({ where: { breedId: row.id } });
    if (cnt === 0) {
      safeToDeleteIds.push(row.id);
      console.log(`  - [可删除] ${row.name} (0 只狗)`);
    } else {
      console.log(`  - [跳过-有引用!] ${row.name} (${cnt} 只狗)`);
    }
  }

  if (!shouldApply) {
    console.log('\n[预演摘要]');
    console.log(`  1. 新增品种：中华田园犬 (MEDIUM / 12m / 10y / 11.5kg)`);
    console.log(`  2. 纠偏与重命名项：${BREED_PATCHES.length} 项`);
    console.log(`  3. 重复品种合并组：${DUPLICATE_MERGES.length} 组`);
    console.log(`  4. 安全下线 0 使用噪音条目：${safeToDeleteIds.length} 个`);
    console.log(`  5. 补全活跃品种别名条目：${Object.keys(ACTIVE_BREED_ALIASES).length} 个`);
    console.log('\n预演完毕。确认无误后附加 --apply 执行事务写入。');
    return;
  }

  await prisma.$transaction(async (tx) => {
    // 1. 新增「中华田园犬」
    const existingPastoral = await tx.dogBreed.findFirst({
      where: { name: '中华田园犬' },
    });
    if (!existingPastoral) {
      await tx.dogBreed.create({
        data: {
          name: '中华田园犬',
          aliases: ['田园犬', '田园', '土狗', '中华田园', '五黑犬', '五红犬'],
          sizeCategory: DogSizeCategory.MEDIUM,
          growthCurveType: GrowthCurveType.STANDARD,
          adultAgeMonths: 12,
          seniorAgeYears: 10,
          averageAdultWeightKg: 11.5,
          isCommon: true,
          bcsScoreMap: [],
        },
      });
      console.log('✓ 已新增品种：中华田园犬');
    }

    // 2. 先将原「贵宾犬（标准）」下 >= 18kg 的大型贵宾迁入巨型贵宾
    if (heavyStdPoodles.length > 0 && giantPoodle) {
      await tx.dog.updateMany({
        where: { id: { in: heavyStdPoodles.map((d) => d.id) } },
        data: { breedId: giantPoodle.id },
      });
      console.log(
        `✓ 已迁移 ${heavyStdPoodles.length} 只 >=18kg 原标准贵宾至巨型/标准档`,
      );
    }

    // 3. 逐条应用纠偏与重命名
    for (const patch of BREED_PATCHES) {
      const target = await tx.dogBreed.findFirst({
        where: {
          name: patch.toName
            ? { in: [patch.fromName, patch.toName] }
            : patch.fromName,
        },
      });
      if (!target) {
        console.log(`- 跳过（未找到）：${patch.fromName}`);
        continue;
      }

      const finalName = patch.toName ?? target.name;
      const nextAliases = patch.addAliases
        ? mergeAliases(finalName, target.aliases, patch.addAliases)
        : target.aliases;

      await tx.dogBreed.update({
        where: { id: target.id },
        data: {
          name: finalName,
          aliases: nextAliases,
          ...(patch.sizeCategory ? { sizeCategory: patch.sizeCategory } : {}),
          ...(patch.growthCurveType
            ? { growthCurveType: patch.growthCurveType }
            : {}),
          ...(patch.adultAgeMonths !== undefined
            ? { adultAgeMonths: patch.adultAgeMonths }
            : {}),
          ...(patch.seniorAgeYears !== undefined
            ? { seniorAgeYears: patch.seniorAgeYears }
            : {}),
          ...(patch.averageAdultWeightKg !== undefined
            ? { averageAdultWeightKg: patch.averageAdultWeightKg }
            : {}),
          ...(patch.bcsScoreMap !== undefined
            ? { bcsScoreMap: patch.bcsScoreMap }
            : {}),
        },
      });
      console.log(`✓ 已更新：${patch.fromName}${patch.toName ? ` → ${patch.toName}` : ''}`);
    }

    // 4. 合并 9 组重复品种
    for (const merge of DUPLICATE_MERGES) {
      const source = await tx.dogBreed.findFirst({
        where: { name: merge.sourceName },
      });
      const target = await tx.dogBreed.findFirst({
        where: { name: merge.targetName },
      });
      if (!source || !target || source.id === target.id) {
        console.log(`- 合并跳过：${merge.sourceName} → ${merge.targetName}`);
        continue;
      }

      const dogCount = await tx.dog.count({ where: { breedId: source.id } });
      if (dogCount > 0) {
        await tx.dog.updateMany({
          where: { breedId: source.id },
          data: { breedId: target.id },
        });
      }

      const mergedAliases = mergeAliases(target.name, target.aliases, [
        source.name,
        ...source.aliases,
        ...merge.extraAliases,
      ]);
      const nextBcsMap =
        target.bcsScoreMap.length > 0 ? target.bcsScoreMap : source.bcsScoreMap;

      await tx.dogBreed.update({
        where: { id: target.id },
        data: { aliases: mergedAliases, bcsScoreMap: nextBcsMap },
      });
      await tx.dogBreed.delete({ where: { id: source.id } });
      console.log(
        `✓ 已合并重复品种：${merge.sourceName} (${dogCount}只) → ${merge.targetName}`,
      );
    }

    // 5. 清理 15 个 0 使用噪音条目
    if (safeToDeleteIds.length > 0) {
      for (const id of safeToDeleteIds) {
        const cnt = await tx.dog.count({ where: { breedId: id } });
        if (cnt === 0) {
          await tx.dogBreed.delete({ where: { id } });
        }
      }
      console.log(`✓ 已清理 ${safeToDeleteIds.length} 个 0 使用噪音条目`);
    }

    // 6. 补全 25 个活跃零别名品种及高频别称
    for (const [breedName, aliases] of Object.entries(ACTIVE_BREED_ALIASES)) {
      const row = await tx.dogBreed.findFirst({ where: { name: breedName } });
      if (!row) continue;
      const merged = mergeAliases(row.name, row.aliases, aliases);
      await tx.dogBreed.update({
        where: { id: row.id },
        data: { aliases: merged },
      });
    }
    console.log('✓ 已补全活跃品种搜索别名');

    // 7. 按真实建档量 Top 30 刷新常见品种标记（含中华田园犬）
    const topUsage = await tx.dog.groupBy({
      by: ['breedId'],
      where: {
        breedId: { not: '00000000-0000-0000-0000-000000000000' },
      },
      _count: { breedId: true },
      orderBy: { _count: { breedId: 'desc' } },
      take: 30,
    });
    const topIds = new Set(topUsage.map((item) => item.breedId));
    const pastoralRow = await tx.dogBreed.findFirst({
      where: { name: '中华田园犬' },
    });
    if (pastoralRow) topIds.add(pastoralRow.id);

    await tx.dogBreed.updateMany({
      data: { isCommon: false },
    });
    await tx.dogBreed.updateMany({
      where: { id: { in: Array.from(topIds) } },
      data: { isCommon: true },
    });
    console.log(`✓ 已按真实建档量刷新常见品种标记（共 ${topIds.size} 个）`);
  });

  const afterCount = await prisma.dogBreed.count();
  console.log(`\n=== 完成！品种总数：${beforeCount} → ${afterCount} ===`);
}

main()
  .catch((error) => {
    console.error('品种库升级失败:', error);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
