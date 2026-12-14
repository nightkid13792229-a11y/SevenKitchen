# SevenKitchen Recipe Editor Field Rules

## Contents

- Target Recipe
- Basic Info
- Recipe Type
- Ingredients
- Nutrition
- Audience
- Production
- Final No-Save Review

## Target Recipe

- Require exact recipe-name match by default.
- If no exact match exists, report near matches and ask the user to choose.
- If multiple exact matches exist, ask the user to choose.
- Treat target confidence as at least 90% only when the list has one exact name match and the opened edit page shows the same name as the user request. Near matches, multiple exact matches, stale filters, cropped names, or inconsistent edit-page names are below the threshold and require user choice.
- Confirm edit mode, draft status, series stage, and target name before filling.

## Basic Info

Recipe name: review only; do not rename by default.

Cover title: fill a series-level short label, not more than 6 个汉字. Do not include life stage by default. Do not use functional words unless function is explicit and confirmed.

Description: write series-level copy. If nutrition review is clean, use this common recipe template:

```text
这是一款以{主蛋白}为核心的日常鲜食配方，搭配{辅助食材}等多种食材。配方注重原料搭配与营养完整性，适合作为日常主食选择。
```

If supporting ingredients cannot be summarized, use:

```text
这是一款以{主蛋白}为核心的日常鲜食配方，搭配多种天然食材。配方注重原料搭配与营养完整性，适合作为日常主食选择。
```

Functional descriptions must explain support and boundaries, avoid medical promises, and be confirmed before filling.

If nutrition review is incomplete, missing data, deficient, excessive, or otherwise warning-level, do not use "营养完整性" or stronger nutrition conclusions. Use neutral draft copy and ask the user before filling, for example:

```text
这是一款以{主蛋白}为核心的日常鲜食配方，搭配多种天然食材。配方用于日常鲜食场景，具体营养结论以最终营养复核为准。
```

Design source: fill `Setar` only when empty. If another source already exists, ask before replacing. If `Setar` is not available, ask before creating it.

Status: do not change. Report current status in the final handoff.

Detail images: first version does not generate or upload detail images.

Video URL: keep existing value; do not fill unless the user provides one.

## Recipe Type

Default to common recipe. Treat as functional only when the user says so, the name or series name says so, or notes and review text say so. Nutrition shape alone is only a possible-functional reminder.

## Ingredients

Do not add, delete, replace, reorder, or reweight recipe ingredients by default.

Review:

- Ingredient list is not empty.
- Names do not look temporary, duplicated, or mistaken.
- Food ingredients are handled by weight and ratio.
- Supplement ingredients are handled by nutrient targets.
- Boundary ingredients such as fish oil, kelp powder, eggshell powder, and nutritional yeast are reminders, not automatic type changes.

Preparation methods:

- Review for missing, vague, unsafe, or nutrition-state-conflicting text.
- Generate suggestions when useful, but fill only after user confirmation.

Nutrition state:

- Review only.
- Do not maintain, create, or replace nutrition profiles.
- Stop on missing data, unverified data, low-confidence data, or state and preparation conflict.

Weights and ratios:

- Review food weights are greater than zero.
- Review food ratios sum near 100%.
- Do not change grams, ratios, or formula proportions.

Supplement targets:

- Review every supplement has target field, label, positive value, and unit.
- Review no duplicate target field in the same supplement.
- Do not change target fields or values without confirmation.

替代补剂:

- May auto-fill only when all high-confidence evidence is present: supplement type matches, DIY is enabled, nutrition data is usable, nutrient target matches, and there is no compound or functional-critical ambiguity.
- Ask for compound, multi-target, incomplete-data, excessive-options, or functional-critical supplements.
- Report all auto-added substitutes in the final handoff.

## Nutrition

Review only; do not edit nutrition standard, energy density, macros, calcium-phosphorus ratio, or report values.

Stop immediately when:

- Full nutrition report is missing.
- Energy density is empty.
- Nutrition data gaps prevent assessment.
- Large missing-data report prevents publish judgment.
- Standard is not expected FEDIAF 2025 and cannot be explained.
- Page nutrition differs from Setar output.

Continue but warn in the final handoff when:

- Minor missing data remains.
- Individual nutrients are deficient or excessive.
- Critical values are near boundaries.
- The recipe is possibly functional but not explicit.

Do not write "完整均衡" unless the report clearly supports it. Do not write "营养完整性" when the report has gaps, deficiencies, excesses, or unresolved warnings.

## Audience

Life stage: review only. Series recipes derive stage from current series stage. Do not modify without confirmation.

Health tags: common, daily, and balanced tags may be auto-selected from existing tags. Functional tags require explicit basis and user confirmation. Do not create new tags without asking.

## Production

Production loss rate: fill `1.05` when empty. Do not overwrite reasonable existing values. Ask on abnormal values such as `5`, `0.05`, or `0`.

Labor hours: fill `2` when empty. Do not overwrite reasonable existing values. Ask on abnormal values such as `0` or values above `24`.

Cooking steps: generate from preparation methods, show to user for review, and fill only after confirmation.

Default cooking-step skeleton:

```text
1. 按原料清单称量所有食材和补剂，确认食材状态与营养档案一致。
2. 将需熟制的肉类、蔬菜或谷物按对应制备方法处理，冷却后备用。
3. 将处理好的食材按配方比例混合，必要时切碎、压泥或搅拌均匀。
4. 待主体食材降至适宜温度后加入补剂类原料，充分混合，避免高温影响营养稳定性。
5. 按生产规格分装、称重、贴标，并按冷藏或冷冻要求保存。
```

## Final No-Save Review

Before stopping, check and report:

- Name, cover image, cover title, description, design source, status.
- Detail images and video are intentionally untouched unless requested.
- Life stage and health tags.
- Production loss rate, labor hours, cooking steps.
- Ingredient list, preparation methods, nutrition state, weights, ratios, supplement targets, 替代补剂.
- Nutrition report, energy density, missing, deficient, and excess items.
- All filled fields, all user-confirmed items, and unresolved risks.

End by stating the page is left before any save or final action for user confirmation.
