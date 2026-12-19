-- 补齐批量新建农贸市场散称 SKU 的初始价格历史，确保价格曲线与部署后核验全绿
INSERT INTO "procurement_sku_price_history" (
  "id",
  "procurement_sku_id",
  "ingredient_id",
  "old_price",
  "new_price",
  "source",
  "note",
  "created_at"
)
SELECT
  md5(random()::text || clock_timestamp()::text || s."id"),
  s."id",
  s."ingredient_id",
  NULL,
  s."current_purchase_price",
  'MANUAL'::"ProcurementSkuPriceHistorySource",
  '批量补齐农贸市场散称商品初始参考价',
  NOW()
FROM "procurement_sku" s
WHERE s."current_purchase_price" IS NOT NULL
  AND s."created_source" = 'BATCH_MIGRATION'
  AND NOT EXISTS (
    SELECT 1 FROM "procurement_sku_price_history" h
    WHERE h."procurement_sku_id" = s."id"
  );
