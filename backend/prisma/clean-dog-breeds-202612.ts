/**
 * 历史狗狗档案品种安全清洗脚本（2026-12-30）
 *
 * 严格对应《狗狗品种库完善与优化执行方案》阶段 4：
 *   - A1: 手填中华田园犬 / 土狗类 → 中华田园犬（保留原体型与体况分）
 *   - A2: 9 月后未迁的已有对应品种手填档 → 对应标准品种（保留原体型与体况分）
 *   - A3: 直接手填已有标准品种名 → 对应标准品种（保留原体型与体况分）
 *   - B1-明确: 「田野猎犬」中备注明确写着田园犬/田园犬串串的 3 只（1 只归中华田园犬，2 只归混血/串串保留备注）
 *   - B3: 原绑标准品种却备注写着「串串」的 2 只矛盾档 → 归混血/串串通道并保留备注与体型
 *
 * 保持不动：
 *   - C1 真正的混血/串串类（134 只）
 *   - B1 无备注的「田野猎犬」（12 只）、B2「英国猎狐犬」（3 只）、B4 零星词（8 只）
 *
 * 强安全校验：
 *   - 预演与写入前，逐只对比清洗前后 resolveDogProfileStage 生命阶段与 calculateDailyEnergyV2ForDog 每日推荐热量；
 *   - 特别检查所有曾下单老客（含 29 单 Foxy），若任何老客出现生命阶段跳变或热量变化 > 5 kcal，直接中止写入！
 *   - 写入前自动导出 JSON 回滚快照，单事务落盘。
 *
 * 用法：
 *   npx ts-node -r tsconfig-paths/register prisma/clean-dog-breeds-202612.ts
 *   npx ts-node -r tsconfig-paths/register prisma/clean-dog-breeds-202612.ts --apply --snapshot=/tmp/breed-cleanup-rollback.json
 */

import * as fs from 'fs';
import { PrismaClient } from '@prisma/client';
import { Dog } from '../src/domain/dog/dog.entity';
import { DogBreed } from '../src/domain/dog/dog-breed.entity';
import {
  ActivityLevel,
  DogGender,
  DogSizeCategory,
  GrowthCurveType,
  LifeStageOverride,
  TreatInputMode,
  TreatLevel,
} from '../src/domain/dog/enums';
import { MIXED_BREED_VIRTUAL_ID } from '../src/domain/dog/constants';
import { resolveDogProfileStage } from '../src/domain/dog/dog-stage.service';
import { calculateDailyEnergyV2ForDog } from '../src/domain/dog/energy-v2';

const prisma = new PrismaClient();
const shouldApply = process.argv.includes('--apply');
const snapshotArg = process.argv.find((arg) => arg.startsWith('--snapshot='));
const snapshotPath = snapshotArg
  ? snapshotArg.replace('--snapshot=', '')
  : `/tmp/breed-cleanup-rollback-${Date.now()}.json`;

const PASTORAL_TERMS = new Set([
  '田园犬',
  '中华田园犬',
  '田园',
  '土狗',
  '小体田园犬',
  '中华田园',
  '田园犬—五黑',
  '五红犬',
]);

const DIRECT_EXISTING_MAP: Record<string, string> = {
  可卡布: '可卡布犬',
  土松: '中国本土松狮犬',
  土松犬: '中国本土松狮犬',
  马尔泰: '马尔泰犬',
  银狐: '日本尖嘴犬',
  銀狐: '日本尖嘴犬',
  小鹿犬: '迷你宾莎犬',
  鹿犬: '迷你宾莎犬',
  迷你宾沙犬: '迷你宾莎犬',
  大麦町: '大麦町犬',
  泰迪熊: '泰迪熊犬',
  澳拉贵: '澳洲拉布拉多贵宾犬（迷你）',
  卡瓦布: '卡瓦布犬',
  Cavapoo: '卡瓦布犬',
  骑士贵宾: '卡瓦布犬',
  棉花面纱犬: '图莱亚尔棉毛犬',
  哈瓦那: '哈瓦那犬',
  捷克狼犬: '捷克斯洛伐克狼犬',
  史宾格: '英国激飞猎犬',
  美卡: '美国可卡犬',
  英国斯塔福: '斯塔福郡斗牛梗',
  瑞牧: '白色瑞士牧羊犬',
};

const STD_TYPED_MAP: Record<string, string> = {
  贵宾犬: '贵宾犬（迷你）',
  巨贵: '贵宾犬（巨型 / 标准）',
  雪纳瑞: '雪纳瑞（迷你）',
  德牧: '德国牧羊犬',
  边牧: '边境牧羊犬',
  边境牧羊犬: '边境牧羊犬',
  杰克罗素梗: '杰克罗素梗',
};

function toDomainBreed(row: any): DogBreed | null {
  if (!row) return null;
  return new DogBreed(
    row.id,
    row.name,
    row.aliases ?? [],
    row.sizeCategory as DogSizeCategory,
    row.growthCurveType as GrowthCurveType,
    row.adultAgeMonths,
    row.seniorAgeYears,
    row.averageAdultWeightKg ?? null,
    Boolean(row.isCommon),
    Array.isArray(row.bcsScoreMap) ? row.bcsScoreMap : [],
  );
}

function toDomainDog(row: any, breedIdOverride?: string, customBreedOverride?: string | null): Dog {
  return new Dog(
    row.id,
    row.ownerId,
    row.name,
    breedIdOverride ?? row.breedId,
    customBreedOverride !== undefined ? customBreedOverride : row.customBreedName,
    row.birthday,
    row.gender as DogGender,
    row.isNeutered,
    row.currentWeightKg,
    row.bcsScore,
    row.activityLevel as ActivityLevel,
    row.lifeStageOverride as LifeStageOverride,
    (row.sizeClassOverride as DogSizeCategory | null) ?? null,
    row.mealsPerDay,
    row.treatInputMode as TreatInputMode,
    row.treatLevel as TreatLevel,
    row.manualTreatKcal ?? null,
    row.medicalHistory ?? null,
    row.allergyFoods ?? null,
    row.pickyFoods ?? null,
    row.cachedTargetFoodKcal,
    row.avatarUrl ?? null,
    row.weightUpdatedAt ?? null,
    row.bcsScoreConfirmedAt ?? null,
    row.bcsConfirmedWeightKg ?? null,
    row.activityLevelConfirmedAt ?? null,
    row.mealsPerDayConfirmedAt ?? null,
    row.preferredFoods ?? null,
    row.matingDate ?? null,
    row.expectedDueDate ?? null,
    row.deliveryDate ?? null,
    row.litterSize ?? null,
  );
}

interface MigrationPlan {
  batch: string;
  dogId: string;
  dogName: string;
  orderCount: number;
  oldBreedId: string;
  oldBreedName: string;
  oldCustomBreedName: string | null;
  newBreedId: string;
  newBreedName: string;
  newCustomBreedName: string | null;
  sizeClassOverride: string | null;
  beforeStage: string;
  afterStage: string;
  beforeKcal: number;
  afterKcal: number;
}

async function main() {
  console.log(
    shouldApply
      ? '=== [APPLY] 开始执行历史狗狗档案品种清洗 ==='
      : '=== [DRY-RUN] 历史狗狗档案品种清洗预演（只读）===',
  );

  const allBreeds = await prisma.dogBreed.findMany();
  const breedById = new Map(allBreeds.map((b) => [b.id, b]));
  const breedByName = new Map(allBreeds.map((b) => [b.name, b]));

  const candidateDogs = await prisma.dog.findMany({
    where: {
      customBreedName: { not: null },
    },
    orderBy: { createdAt: 'desc' },
  });

  const orderCountsRaw = await prisma.$queryRaw<
    Array<{ dog_id: string; cnt: bigint }>
  >`
    SELECT d.id AS dog_id,
      (SELECT COUNT(*) FROM "order" o WHERE o.dog_id = d.id) +
      (SELECT COUNT(*) FROM custom_recipe_order c WHERE c.dog_id = d.id) AS cnt
    FROM dog d
    WHERE d.custom_breed_name IS NOT NULL
  `;
  const orderCountMap = new Map(
    orderCountsRaw.map((r) => [r.dog_id, Number(r.cnt)]),
  );

  const plans: MigrationPlan[] = [];
  const asOf = new Date();

  for (const dog of candidateDogs) {
    const customName = (dog.customBreedName ?? '').trim();
    if (!customName) continue;

    const currentBreedRow = breedById.get(dog.breedId) ?? null;
    const currentBreedName = currentBreedRow?.name ?? '[自定义]';
    let batch = '';
    let targetBreedId = '';
    let targetBreedName = '';
    let nextCustomBreedName: string | null = null;

    // B1 明确备注：田野猎犬 + 田园犬 / 田园犬串串
    if (currentBreedName === '田野猎犬') {
      if (customName === '田园犬') {
        const pastoral = breedByName.get('中华田园犬');
        if (!pastoral) throw new Error('缺少目标品种：中华田园犬，请先执行阶段 2 品种库升级');
        batch = 'B1-明确';
        targetBreedId = pastoral.id;
        targetBreedName = pastoral.name;
        nextCustomBreedName = null;
      } else if (customName === '田园犬串串') {
        batch = 'B1-明确(串串)';
        targetBreedId = MIXED_BREED_VIRTUAL_ID;
        targetBreedName = '[混血/串串]';
        nextCustomBreedName = customName;
      } else {
        continue;
      }
    }
    // A1: 中华田园犬 / 土狗类
    else if (PASTORAL_TERMS.has(customName)) {
      const pastoral = breedByName.get('中华田园犬');
      if (!pastoral) throw new Error('缺少目标品种：中华田园犬，请先执行阶段 2 品种库升级');
      batch = 'A1';
      targetBreedId = pastoral.id;
      targetBreedName = pastoral.name;
      nextCustomBreedName = null;
    }
    // A2: 已有对应品种/别名
    else if (DIRECT_EXISTING_MAP[customName]) {
      const targetName = DIRECT_EXISTING_MAP[customName];
      const target = breedByName.get(targetName);
      if (!target) throw new Error(`缺少目标品种：${targetName}`);
      batch = 'A2';
      targetBreedId = target.id;
      targetBreedName = target.name;
      nextCustomBreedName = null;
    }
    // A3: 直接手填标准品种名
    else if (customName === '泰迪' || STD_TYPED_MAP[customName]) {
      const targetName =
        customName === '泰迪'
          ? dog.currentWeightKg <= 3.5
            ? '贵宾犬（玩具）'
            : '贵宾犬（迷你）'
          : STD_TYPED_MAP[customName];
      const target = breedByName.get(targetName);
      if (!target) throw new Error(`缺少目标品种：${targetName}`);
      batch = 'A3';
      targetBreedId = target.id;
      targetBreedName = target.name;
      nextCustomBreedName = null;
    }
    // B3: 绑定了标准品种但手填备注写着「串串」
    else if (
      currentBreedRow !== null &&
      (customName.includes('串') || customName.includes('混血'))
    ) {
      batch = 'B3';
      targetBreedId = MIXED_BREED_VIRTUAL_ID;
      targetBreedName = '[混血/串串]';
      nextCustomBreedName = customName;
    } else {
      continue;
    }

    const beforeBreed = toDomainBreed(currentBreedRow);
    const afterBreed = toDomainBreed(breedById.get(targetBreedId) ?? null);
    const beforeDog = toDomainDog(dog);
    const afterDog = toDomainDog(dog, targetBreedId, nextCustomBreedName);

    const beforeStage = resolveDogProfileStage(
      {
        birthday: beforeDog.birthday,
        gender: beforeDog.gender,
        activityLevel: beforeDog.activityLevel,
        lifeStageOverride: beforeDog.lifeStageOverride,
        sizeClassOverride: beforeDog.sizeClassOverride,
        now: asOf,
      },
      beforeBreed,
    ).effectiveLifeStage;

    const afterStage = resolveDogProfileStage(
      {
        birthday: afterDog.birthday,
        gender: afterDog.gender,
        activityLevel: afterDog.activityLevel,
        lifeStageOverride: afterDog.lifeStageOverride,
        sizeClassOverride: afterDog.sizeClassOverride,
        now: asOf,
      },
      afterBreed,
    ).effectiveLifeStage;

    const beforeKcal = Math.round(
      calculateDailyEnergyV2ForDog(beforeDog, beforeBreed, asOf).dailyEnergyKcal,
    );
    const afterKcal = Math.round(
      calculateDailyEnergyV2ForDog(afterDog, afterBreed, asOf).dailyEnergyKcal,
    );

    plans.push({
      batch,
      dogId: dog.id,
      dogName: dog.name,
      orderCount: orderCountMap.get(dog.id) ?? 0,
      oldBreedId: dog.breedId,
      oldBreedName: currentBreedName,
      oldCustomBreedName: dog.customBreedName,
      newBreedId: targetBreedId,
      newBreedName: targetBreedName,
      newCustomBreedName: nextCustomBreedName,
      sizeClassOverride: dog.sizeClassOverride,
      beforeStage,
      afterStage,
      beforeKcal,
      afterKcal,
    });
  }

  // 汇总统计
  const byBatch = new Map<string, number>();
  for (const p of plans) {
    byBatch.set(p.batch, (byBatch.get(p.batch) ?? 0) + 1);
  }
  console.log('\n[批次汇总]');
  for (const [b, cnt] of byBatch.entries()) {
    console.log(`  - ${b}: ${cnt} 只`);
  }
  console.log(`  合计待清洗：${plans.length} 只`);

  const stageChanges = plans.filter((p) => p.beforeStage !== p.afterStage);
  const kcalChanges = plans.filter(
    (p) => Math.abs(p.beforeKcal - p.afterKcal) > 5,
  );
  const orderedPlans = plans.filter((p) => p.orderCount > 0);
  const orderedAnomalies = orderedPlans.filter(
    (p) => p.beforeStage !== p.afterStage || Math.abs(p.beforeKcal - p.afterKcal) > 5,
  );

  console.log(`\n[生命阶段/热量对比校验]`);
  console.log(`  - 全部档案阶段变化：${stageChanges.length} 只`);
  for (const c of stageChanges) {
    console.log(
      `    * ${c.dogName} (${c.batch}, ${c.orderCount}单): ${c.beforeStage} → ${c.afterStage} (${c.beforeKcal} → ${c.afterKcal} kcal)`,
    );
  }
  console.log(`  - 全部档案热量变化 >5 kcal：${kcalChanges.length} 只`);
  for (const c of kcalChanges) {
    console.log(
      `    * ${c.dogName} (${c.batch}, ${c.orderCount}单): ${c.beforeKcal} → ${c.afterKcal} kcal (${c.oldCustomBreedName} → ${c.newBreedName})`,
    );
  }

  console.log(`\n[曾下单老客逐只核验（共 ${orderedPlans.length} 只）]`);
  for (const o of orderedPlans) {
    console.log(
      `  - ${o.dogName} (${o.orderCount}单, ${o.batch}): ${o.oldCustomBreedName} → ${o.newBreedName} | 体型=${o.sizeClassOverride ?? '默认'} | 阶段 ${o.beforeStage}→${o.afterStage} | 热量 ${o.beforeKcal}→${o.afterKcal} kcal`,
    );
  }

  if (orderedAnomalies.length > 0) {
    console.error(
      `\n✗ 阻断！检测到 ${orderedAnomalies.length} 只曾下单老客出现阶段或热量异常变化，已中止写入！`,
    );
    process.exit(1);
  }

  if (!shouldApply) {
    console.log(
      '\n✓ 预演通过：所有曾下单老客生命阶段与每日热量 0 异常跳变。附加 --apply 可正式执行。',
    );
    return;
  }

  // 写出可回滚快照
  fs.writeFileSync(
    snapshotPath,
    JSON.stringify(
      {
        createdAt: new Date().toISOString(),
        total: plans.length,
        records: plans.map((p) => ({
          dogId: p.dogId,
          dogName: p.dogName,
          oldBreedId: p.oldBreedId,
          oldCustomBreedName: p.oldCustomBreedName,
          newBreedId: p.newBreedId,
          newCustomBreedName: p.newCustomBreedName,
        })),
      },
      null,
      2,
    ),
    'utf-8',
  );
  console.log(`\n✓ 回滚快照已保存：${snapshotPath}`);

  await prisma.$transaction(async (tx) => {
    for (const p of plans) {
      await tx.dog.update({
        where: { id: p.dogId },
        data: {
          breedId: p.newBreedId,
          customBreedName: p.newCustomBreedName,
        },
      });
    }
  });

  console.log(`✓ 清洗完成：共安全迁移 ${plans.length} 只历史档案（老客 0 异常跳变）。`);
}

main()
  .catch((error) => {
    console.error('历史档案清洗失败:', error);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
