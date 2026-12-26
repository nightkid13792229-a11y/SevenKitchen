-- Phase 2: WeCom sidebar (Setar客服助手 AgentId)
ALTER TABLE "customer_service_config"
  ADD COLUMN IF NOT EXISTS "wecom_agent_id" VARCHAR(40);
