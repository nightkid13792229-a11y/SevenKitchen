-- 补剂标签识图与链接抓取用途迁移（2026-12-20，双内置 Agent 精简第二步 2C）
--
-- 背景：SupplementLabelVisionService 与 SupplementLinkPreviewService 此前硬编码使用
-- INGREDIENT_INTAKE（且需要视觉可用模型）。为在 Step 3 安全下线 INGREDIENT_INTAKE，
-- 先将现网已启用的 INGREDIENT_INTAKE 配置平滑复制到 SUPPLEMENT_LABEL。
-- 幂等：
--   1. SUPPLEMENT_LABEL 行不存在时插入；
--   2. SUPPLEMENT_LABEL 行已存在但为未启用空占位行（enabled = false 且 api_key_encrypted IS NULL）时覆写补齐；
--   3. SUPPLEMENT_LABEL 已人工配置过有效密钥或已启用时绝不覆盖。

INSERT INTO "agent_provider_config" (
  "id",
  "purpose",
  "provider",
  "enabled",
  "base_url",
  "model",
  "review_model",
  "api_key_encrypted",
  "api_key_last4",
  "max_concurrency",
  "request_timeout_ms",
  "retry_count",
  "created_at",
  "updated_at"
)
SELECT
  md5(random()::text || clock_timestamp()::text),
  'SUPPLEMENT_LABEL',
  source."provider",
  source."enabled",
  source."base_url",
  source."model",
  source."review_model",
  source."api_key_encrypted",
  source."api_key_last4",
  source."max_concurrency",
  source."request_timeout_ms",
  source."retry_count",
  now(),
  now()
FROM "agent_provider_config" AS source
WHERE source."purpose" = 'INGREDIENT_INTAKE'
  AND source."provider" = 'DEEPSEEK'
  AND source."enabled" = true
  AND source."api_key_encrypted" IS NOT NULL
ON CONFLICT ("purpose", "provider") DO UPDATE
SET
  "enabled" = EXCLUDED."enabled",
  "base_url" = EXCLUDED."base_url",
  "model" = EXCLUDED."model",
  "review_model" = EXCLUDED."review_model",
  "api_key_encrypted" = EXCLUDED."api_key_encrypted",
  "api_key_last4" = EXCLUDED."api_key_last4",
  "max_concurrency" = EXCLUDED."max_concurrency",
  "request_timeout_ms" = EXCLUDED."request_timeout_ms",
  "retry_count" = EXCLUDED."retry_count",
  "updated_at" = now()
WHERE "agent_provider_config"."enabled" = false
  AND "agent_provider_config"."api_key_encrypted" IS NULL;
