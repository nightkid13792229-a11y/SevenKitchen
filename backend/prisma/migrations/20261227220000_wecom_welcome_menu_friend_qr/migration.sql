-- Add official WeCom KF welcome menu & friend QR card configuration fields
ALTER TABLE "customer_service_config"
  ADD COLUMN IF NOT EXISTS "welcome_menu_enabled" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS "welcome_menu_head" VARCHAR(500),
  ADD COLUMN IF NOT EXISTS "welcome_menu_button_text" VARCHAR(120),
  ADD COLUMN IF NOT EXISTS "welcome_menu_tail" VARCHAR(300),
  ADD COLUMN IF NOT EXISTS "friend_qr_image_url" VARCHAR(500),
  ADD COLUMN IF NOT EXISTS "friend_qr_reply_text" VARCHAR(500);
