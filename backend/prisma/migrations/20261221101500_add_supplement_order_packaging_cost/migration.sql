-- 补剂订单内部包材成本（按包材自动扣减新规则核算，仅后台/毛利分析可见，不对顾客展示）
ALTER TABLE "supplement_order"
ADD COLUMN IF NOT EXISTS "packaging_cost" DECIMAL(10, 2) NOT NULL DEFAULT 0;
