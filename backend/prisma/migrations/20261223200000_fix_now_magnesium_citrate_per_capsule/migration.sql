-- 修正 NOW FOODS 柠檬酸镁（133.33mg镁/粒，120粒/瓶）的单粒镁含量：
-- 瓶身 Supplement Facts 为 Serving Size 3 Veg Capsules = 400 mg Magnesium，
-- 折算每粒应为 133.3333 mg（properties.active_nutrients 已为 133.3333 mg），
-- 历史上将每份 3 粒总量 400 mg 直接按 PER_SERVING（每粒）录进了 nutrition_profile 与 nutrition_food，
-- 导致制作单与预分装补剂的镁用量偏少 3 倍。

UPDATE ingredient
SET
  nutrition_profile = jsonb_set(
    jsonb_set(
      nutrition_profile,
      '{minerals,magnesium}',
      '133.3333'::jsonb,
      true
    ),
    '{meta,versionNote}',
    to_jsonb('NOW FOODS 柠檬酸镁每份 3 粒含 400mg 镁，折算每粒 133.3333mg；2026-12-23 修正历史将每份总量误录为每粒 400mg 的问题'::text),
    true
  ),
  updated_at = NOW()
WHERE id = '15fdc850-ffb3-4a9b-bea5-741d7a545f9d'
  AND type = 'SUPPLEMENT'
  AND nutrition_profile IS NOT NULL
  AND (nutrition_profile->'minerals'->>'magnesium') IS NOT NULL
  AND (nutrition_profile->'minerals'->>'magnesium')::numeric = 400;

UPDATE nutrition_food nf
SET
  nutrition_data = jsonb_set(
    jsonb_set(
      nf.nutrition_data,
      '{minerals,magnesium}',
      '133.3333'::jsonb,
      true
    ),
    '{meta,versionNote}',
    to_jsonb('NOW FOODS 柠檬酸镁每份 3 粒含 400mg 镁，折算每粒 133.3333mg；2026-12-23 修正历史将每份总量误录为每粒 400mg 的问题'::text),
    true
  ),
  updated_at = NOW()
WHERE (
    nf.id = 'ab4a3cee-51ee-4921-b6f1-b2e233db6f91'
    OR EXISTS (
      SELECT 1
      FROM nutrition_food_mapping nfm
      WHERE nfm.nutrition_food_id = nf.id
        AND nfm.ingredient_id = '15fdc850-ffb3-4a9b-bea5-741d7a545f9d'
    )
  )
  AND nf.nutrition_data IS NOT NULL
  AND (nf.nutrition_data->'minerals'->>'magnesium') IS NOT NULL
  AND (nf.nutrition_data->'minerals'->>'magnesium')::numeric = 400;
