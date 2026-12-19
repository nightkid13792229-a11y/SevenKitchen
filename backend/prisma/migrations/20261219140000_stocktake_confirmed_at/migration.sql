-- 盘点行与明细点持久化「已确认」时间戳，避免刷新/重新打开草稿时将未确认的自动保存值误标为已盘
ALTER TABLE "inventory_stocktake_line"
ADD COLUMN IF NOT EXISTS "confirmed_at" TIMESTAMP(3);

ALTER TABLE "inventory_stocktake_portion"
ADD COLUMN IF NOT EXISTS "confirmed_at" TIMESTAMP(3);
