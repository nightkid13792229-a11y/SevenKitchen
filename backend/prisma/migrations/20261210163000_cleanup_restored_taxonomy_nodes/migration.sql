-- 2026-12-10: 清理 2026-12-10 14:43 部署时被旧 seed 脚本误恢复的 10 个需求分类节点
-- （运营在 14:37 已手动删除，仅清理当前无子节点且无任何系列归属的孤立节点，确保幂等安全）

DELETE FROM "recipe_taxonomy_node" target
USING "recipe_taxonomy_kind" k
WHERE target."kind_id" = k.id
  AND (
    (
      k.code = 'MAIN_PROTEIN'
      AND target.name IN ('三文鱼', '青花鱼', '鲈鱼', '沙丁鱼', '龙利鱼')
      AND EXISTS (
        SELECT 1
        FROM "recipe_taxonomy_node" p
        WHERE p.id = target."parent_id"
          AND p.name = '鱼类'
      )
    )
    OR (
      k.code = 'SCENARIO'
      AND target."parent_id" IS NULL
      AND target.name IN ('初次尝试', '换粮过渡', '出行')
    )
    OR (
      k.code = 'SEASON'
      AND target."parent_id" IS NULL
      AND target.name IN ('应季', '换季敏感期')
    )
  )
  AND NOT EXISTS (
    SELECT 1
    FROM "recipe_series_taxonomy" link
    WHERE link."node_id" = target.id
  )
  AND NOT EXISTS (
    SELECT 1
    FROM "recipe_taxonomy_node" child
    WHERE child."parent_id" = target.id
  );
