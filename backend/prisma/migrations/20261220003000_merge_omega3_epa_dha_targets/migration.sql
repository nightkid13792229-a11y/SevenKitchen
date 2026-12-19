-- 将历史上拆分成 fattyAcids.epa + fattyAcids.dha 两条的补剂目标，统一合并为派生目标 derived.epaDha（EPA + DHA 合并总量）。
-- 仅作用于同时包含 fattyAcids.epa 与 fattyAcids.dha、且尚未包含 derived.epaDha 的记录，幂等安全。
-- 不修改已下单快照（supplement_order / supplement_order_item / diy_sheet.snapshot）。

-- 1. nutrition_food.default_supplement_targets
UPDATE nutrition_food nf
SET default_supplement_targets = COALESCE(
      (
        SELECT jsonb_agg(elem)
        FROM jsonb_array_elements(nf.default_supplement_targets::jsonb) AS elem
        WHERE elem->>'fieldPath' NOT IN ('fattyAcids.epa', 'fattyAcids.dha')
      ),
      '[]'::jsonb
    ) || jsonb_build_array(
      jsonb_build_object(
        'fieldPath', 'derived.epaDha',
        'label', 'EPA + DHA',
        'unit', 'mg'
      )
    )
WHERE nf.default_supplement_targets IS NOT NULL
  AND jsonb_typeof(nf.default_supplement_targets::jsonb) = 'array'
  AND EXISTS (
    SELECT 1 FROM jsonb_array_elements(nf.default_supplement_targets::jsonb) AS e
    WHERE e->>'fieldPath' = 'fattyAcids.epa'
  )
  AND EXISTS (
    SELECT 1 FROM jsonb_array_elements(nf.default_supplement_targets::jsonb) AS e
    WHERE e->>'fieldPath' = 'fattyAcids.dha'
  )
  AND NOT EXISTS (
    SELECT 1 FROM jsonb_array_elements(nf.default_supplement_targets::jsonb) AS e
    WHERE e->>'fieldPath' = 'derived.epaDha'
  );

-- 2. design_recipe_item.supplement_targets + nutrient_target_key / nutrient_target_value
WITH merged_design AS (
  SELECT
    dri.id,
    CASE
      WHEN epa.val IS NOT NULL AND dha.val IS NOT NULL
        THEN ROUND((epa.val + dha.val)::numeric, 2)::double precision
      ELSE NULL
    END AS combined_val,
    COALESCE(
      (
        SELECT jsonb_agg(elem)
        FROM jsonb_array_elements(dri.supplement_targets::jsonb) AS elem
        WHERE elem->>'fieldPath' NOT IN ('fattyAcids.epa', 'fattyAcids.dha')
      ),
      '[]'::jsonb
    ) AS other_targets
  FROM design_recipe_item dri
  CROSS JOIN LATERAL (
    SELECT NULLIF(e->>'targetValue', '')::double precision AS val
    FROM jsonb_array_elements(dri.supplement_targets::jsonb) AS e
    WHERE e->>'fieldPath' = 'fattyAcids.epa'
    LIMIT 1
  ) epa
  CROSS JOIN LATERAL (
    SELECT NULLIF(e->>'targetValue', '')::double precision AS val
    FROM jsonb_array_elements(dri.supplement_targets::jsonb) AS e
    WHERE e->>'fieldPath' = 'fattyAcids.dha'
    LIMIT 1
  ) dha
  WHERE dri.supplement_targets IS NOT NULL
    AND jsonb_typeof(dri.supplement_targets::jsonb) = 'array'
    AND NOT EXISTS (
      SELECT 1 FROM jsonb_array_elements(dri.supplement_targets::jsonb) AS e
      WHERE e->>'fieldPath' = 'derived.epaDha'
    )
)
UPDATE design_recipe_item dri
SET
  supplement_targets = md.other_targets || jsonb_build_array(
    jsonb_build_object(
      'fieldPath', 'derived.epaDha',
      'nutrientTargetKey', 'epaDha',
      'label', 'EPA + DHA',
      'unit', 'mg',
      'targetValue', CASE WHEN md.combined_val IS NOT NULL THEN to_jsonb(md.combined_val) ELSE 'null'::jsonb END,
      'expressionBasis', NULL
    )
  ),
  nutrient_target_key = CASE
    WHEN dri.nutrient_target_key IN ('epa', 'dha') THEN 'epaDha'
    ELSE dri.nutrient_target_key
  END,
  nutrient_target_value = CASE
    WHEN dri.nutrient_target_key IN ('epa', 'dha') THEN md.combined_val
    ELSE dri.nutrient_target_value
  END
FROM merged_design md
WHERE dri.id = md.id;

-- 3. recipe_item.supplement_targets + nutrient_target_key / nutrient_target_value
WITH merged_recipe AS (
  SELECT
    ri.id,
    CASE
      WHEN epa.val IS NOT NULL AND dha.val IS NOT NULL
        THEN ROUND((epa.val + dha.val)::numeric, 2)::double precision
      ELSE NULL
    END AS combined_val,
    COALESCE(
      (
        SELECT jsonb_agg(elem)
        FROM jsonb_array_elements(ri.supplement_targets::jsonb) AS elem
        WHERE elem->>'fieldPath' NOT IN ('fattyAcids.epa', 'fattyAcids.dha')
      ),
      '[]'::jsonb
    ) AS other_targets
  FROM recipe_item ri
  CROSS JOIN LATERAL (
    SELECT NULLIF(e->>'targetValuePerKg', '')::double precision AS val
    FROM jsonb_array_elements(ri.supplement_targets::jsonb) AS e
    WHERE e->>'fieldPath' = 'fattyAcids.epa'
    LIMIT 1
  ) epa
  CROSS JOIN LATERAL (
    SELECT NULLIF(e->>'targetValuePerKg', '')::double precision AS val
    FROM jsonb_array_elements(ri.supplement_targets::jsonb) AS e
    WHERE e->>'fieldPath' = 'fattyAcids.dha'
    LIMIT 1
  ) dha
  WHERE ri.supplement_targets IS NOT NULL
    AND jsonb_typeof(ri.supplement_targets::jsonb) = 'array'
    AND NOT EXISTS (
      SELECT 1 FROM jsonb_array_elements(ri.supplement_targets::jsonb) AS e
      WHERE e->>'fieldPath' = 'derived.epaDha'
    )
)
UPDATE recipe_item ri
SET
  supplement_targets = mr.other_targets || jsonb_build_array(
    jsonb_build_object(
      'fieldPath', 'derived.epaDha',
      'label', 'EPA + DHA',
      'unit', 'mg',
      'targetValuePerKg', CASE WHEN mr.combined_val IS NOT NULL THEN to_jsonb(mr.combined_val) ELSE 'null'::jsonb END
    )
  ),
  nutrient_target_key = CASE
    WHEN ri.nutrient_target_key IN ('epa', 'dha') THEN 'epaDha'
    ELSE ri.nutrient_target_key
  END,
  nutrient_target_value = CASE
    WHEN ri.nutrient_target_key IN ('epa', 'dha') THEN mr.combined_val
    ELSE ri.nutrient_target_value
  END
FROM merged_recipe mr
WHERE ri.id = mr.id;
