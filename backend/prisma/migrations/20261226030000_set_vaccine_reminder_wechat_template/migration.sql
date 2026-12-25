-- 显式配置疫苗提醒使用的微信订阅消息模板编号（「养宠日历提醒」：宠物名称/提醒类型/计划时间/备注）
-- 仅在尚未配置时写入，避免覆盖运营后续在管理后台修改的自定义编号
UPDATE "global_config"
SET "wechat_template_vaccine_reminder" = 'jN7OhiFD_oXb_IrLR37_S3_po92CilrHAMMvXvsV9qw'
WHERE "id" = 'singleton'
  AND ("wechat_template_vaccine_reminder" IS NULL OR btrim("wechat_template_vaccine_reminder") = '');
