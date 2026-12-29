# Dog Breed Seed Script

## 运行 Seed 脚本

在运行 seed 脚本之前，确保：
1. 数据库已创建并运行
2. Prisma migrations 已执行
3. `DATABASE_URL` 环境变量已设置

### 运行方式

```bash
# 方式1: 使用 ts-node 直接运行
cd backend
npx ts-node -r tsconfig-paths/register prisma/seed-dog-breeds.ts

# 方式2: 使用 tsx (如果已安装)
npx tsx prisma/seed-dog-breeds.ts
```

### 全量品种库初始化（新环境推荐顺序）

```bash
cd backend
# 1. 初始化基础 200 品种
npx ts-node -r tsconfig-paths/register prisma/seed-dog-breeds-200.ts
# 2. 应用 2026-09 杂交/俗称品种补充
npx ts-node -r tsconfig-paths/register prisma/apply-breed-library-updates.ts --apply
# 3. 应用 2026-12 品种库规范化（中华田园犬、贵宾 4 档、临界犬种校准、去重与清噪音、活跃别名补全）
npx ts-node -r tsconfig-paths/register prisma/optimize-breed-library-202612.ts --apply
```

### 快速最小 Seed 数据（12 种常见犬种）

运行 `prisma/seed-dog-breeds.ts` 会创建以下常见犬种（已同步最新全角标准命名与口径）：
- 拉布拉多 (LARGE)
- 贵宾犬（玩具） (SMALL)
- 贵宾犬（迷你） (SMALL)
- 中华田园犬 (MEDIUM)
- 金毛 (LARGE)
- 比熊 (SMALL)
- 哈士奇 (MEDIUM)
- 德国牧羊犬 (LARGE)
- 边境牧羊犬 (MEDIUM)
- 柯基 (MEDIUM)
- 萨摩耶 (MEDIUM)
- 大丹犬 (GIANT)

脚本是幂等的：如果品种已存在，会跳过创建。

