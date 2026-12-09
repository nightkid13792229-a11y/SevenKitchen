-- 15天装 / 30天装标准备餐周期阶梯折扣率（2026-12-10）
-- 只给 global_config 新增两列并带默认值，安全可回滚，不修改任何已有订单或配方快照。
ALTER TABLE "global_config"
  ADD COLUMN "cycle_15_discount_rate" DECIMAL(5,4) NOT NULL DEFAULT 0.98,
  ADD COLUMN "cycle_30_discount_rate" DECIMAL(5,4) NOT NULL DEFAULT 0.95;
