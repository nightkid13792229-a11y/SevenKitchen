-- 修正 KAL 骨粉片（250片/瓶）的单片营养含量：
-- 瓶身 Supplement Facts 为 Serving Size: 2 Tablets，
-- 历史上将每份 2 片的含量（钙 500mg / 磷 200mg / 镁 5mg / 铁 0.9mg / 锌 0.04mg / 维D 200IU / 维K 20μg）
-- 直接按 PER_SERVING（每片）录进了 nutrition_profile 与 nutrition_food；
-- 而铜（0.006mg）与锰（0.006mg）原本已是单片值，保持不变。
-- 折半后与 properties.active_nutrients 的单片数值完全一致。

UPDATE ingredient
SET
  nutrition_profile = jsonb_set(
    jsonb_set(
      jsonb_set(
        nutrition_profile,
        '{minerals}',
        COALESCE(nutrition_profile->'minerals', '{}'::jsonb) || jsonb_build_object(
          'calcium', 250,
          'phosphorus', 100,
          'magnesium', 2.5,
          'iron', 0.45,
          'zinc', 0.02
        ),
        true
      ),
      '{vitamins}',
      COALESCE(nutrition_profile->'vitamins', '{}'::jsonb) || jsonb_build_object(
        'vitaminD', 100,
        'vitaminK', 10
      ),
      true
    ),
    '{meta,versionNote}',
    to_jsonb('KAL 骨粉片（250片/瓶）每份 2 片，折算每片钙 250mg / 磷 100mg / 镁 2.5mg / 铁 0.45mg / 锌 0.02mg / 维D 100IU / 维K 10μg；2026-12-23 修正历史将每份 2 片总量误录为每片的问题'::text),
    true
  ),
  updated_at = NOW()
WHERE id = '8a6d64b8-26c6-4b47-a5ea-125406157096'
  AND type = 'SUPPLEMENT'
  AND nutrition_profile IS NOT NULL
  AND (nutrition_profile->'minerals'->>'calcium') IS NOT NULL
  AND (nutrition_profile->'minerals'->>'calcium')::numeric = 500
  AND (nutrition_profile->'minerals'->>'phosphorus')::numeric = 200;

UPDATE nutrition_food nf
SET
  nutrition_data = jsonb_set(
    jsonb_set(
      jsonb_set(
        nf.nutrition_data,
        '{minerals}',
        COALESCE(nf.nutrition_data->'minerals', '{}'::jsonb) || jsonb_build_object(
          'calcium', 250,
          'phosphorus', 100,
          'magnesium', 2.5,
          'iron', 0.45,
          'zinc', 0.02
        ),
        true
      ),
      '{vitamins}',
      COALESCE(nf.nutrition_data->'vitamins', '{}'::jsonb) || jsonb_build_object(
        'vitaminD', 100,
        'vitaminK', 10
      ),
      true
    ),
    '{meta,versionNote}',
    to_jsonb('KAL 骨粉片（250片/瓶）每份 2 片，折算每片钙 250mg / 磷 100mg / 镁 2.5mg / 铁 0.45mg / 锌 0.02mg / 维D 100IU / 维K 10μg；2026-12-23 修正历史将每份 2 片总量误录为每片的问题'::text),
    true
  ),
  updated_at = NOW()
WHERE (
    nf.id = '7eb2d20b-fb20-4b74-985c-dafb87db4319'
    OR EXISTS (
      SELECT 1
      FROM nutrition_food_mapping nfm
      WHERE nfm.nutrition_food_id = nf.id
        AND nfm.ingredient_id = '8a6d64b8-26c6-4b47-a5ea-125406157096'
    )
  )
  AND nf.nutrition_data IS NOT NULL
  AND (nf.nutrition_data->'minerals'->>'calcium') IS NOT NULL
  AND (nf.nutrition_data->'minerals'->>'calcium')::numeric = 500
  AND (nf.nutrition_data->'minerals'->>'phosphorus')::numeric = 200;
