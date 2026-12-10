-- 2026-12-10: 移除需求分类「工艺形态（PROCESS）」维度及其节点与历史归属

-- 1. 清理 recipe_series.release_draft->'taxonomy' 中指向 PROCESS 分类的草稿链接
UPDATE "recipe_series" rs
SET "release_draft" = jsonb_set(
  rs."release_draft"::jsonb,
  '{taxonomy}',
  COALESCE(
    (
      SELECT jsonb_agg(elem)
      FROM jsonb_array_elements(rs."release_draft"::jsonb -> 'taxonomy') AS elem
      WHERE (elem ->> 'kindId') NOT IN (
        SELECT id FROM "recipe_taxonomy_kind" WHERE code = 'PROCESS'
      )
      AND (elem ->> 'nodeId') NOT IN (
        SELECT n.id
        FROM "recipe_taxonomy_node" n
        JOIN "recipe_taxonomy_kind" k ON k.id = n."kind_id"
        WHERE k.code = 'PROCESS'
      )
    ),
    '[]'::jsonb
  )
)
WHERE rs."release_draft" IS NOT NULL
  AND jsonb_typeof(rs."release_draft"::jsonb -> 'taxonomy') = 'array'
  AND EXISTS (
    SELECT 1
    FROM jsonb_array_elements(rs."release_draft"::jsonb -> 'taxonomy') AS elem
    WHERE (elem ->> 'kindId') IN (
      SELECT id FROM "recipe_taxonomy_kind" WHERE code = 'PROCESS'
    )
    OR (elem ->> 'nodeId') IN (
      SELECT n.id
      FROM "recipe_taxonomy_node" n
      JOIN "recipe_taxonomy_kind" k ON k.id = n."kind_id"
      WHERE k.code = 'PROCESS'
    )
  );

-- 2. 解绑所有挂在「工艺形态」上的食谱系列归属
DELETE FROM "recipe_series_taxonomy"
WHERE "kind_id" IN (
  SELECT id FROM "recipe_taxonomy_kind" WHERE code = 'PROCESS'
)
OR "node_id" IN (
  SELECT n.id
  FROM "recipe_taxonomy_node" n
  JOIN "recipe_taxonomy_kind" k ON k.id = n."kind_id"
  WHERE k.code = 'PROCESS'
);

-- 3. 先删子节点、再删父节点（满足 parent_id 外键 ON DELETE RESTRICT）
DELETE FROM "recipe_taxonomy_node"
WHERE "parent_id" IS NOT NULL
  AND "kind_id" IN (
    SELECT id FROM "recipe_taxonomy_kind" WHERE code = 'PROCESS'
  );

DELETE FROM "recipe_taxonomy_node"
WHERE "kind_id" IN (
  SELECT id FROM "recipe_taxonomy_kind" WHERE code = 'PROCESS'
);

-- 4. 删除「工艺形态」分类本身
DELETE FROM "recipe_taxonomy_kind"
WHERE code = 'PROCESS';
