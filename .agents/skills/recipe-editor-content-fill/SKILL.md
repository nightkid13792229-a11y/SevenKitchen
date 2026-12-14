---
name: recipe-editor-content-fill
description: Use only when the current workspace is the SevenKitchen project and the task involves SevenKitchen Web admin recipe edit pages for Setar-submitted recipe drafts, including Chinese requests like “填食谱：食谱名”, “食谱填充：食谱名”, or “后台补齐食谱：食谱名”.
---

# Recipe Editor Content Fill

## Overview

Complete SevenKitchen Web admin recipe edit pages from Setar-submitted drafts while preserving human control over login, images, risky nutrition wording, and saving.

## Required Inputs

- A recipe name from the user.
- Current SevenKitchen workspace context.
- Web admin access through the user's browser session.

If the recipe name is missing, ask for it before doing anything else.

## Hard Boundaries

- This skill is SevenKitchen-only. Before any browser or page action, confirm the current workspace is `/Users/zhaochen/Documents/SevenKitchen` or a SevenKitchen git worktree. If not, stop and say the skill is scoped to SevenKitchen.
- Stop on login, password, captcha, SMS verification, QR login, permission failure, or session expiry.
- Never ask for, record, infer, or fill credentials.
- Do not click save, publish, submit, or any equivalent final action.
- Do not call production write APIs by default.
- Use exact recipe-name matching by default. Treat target confidence as at least 90% only when page data shows one exact name match and the edit-page name matches the user-provided name; otherwise stop and ask.
- Do not change recipe structure, weights, ratios, nutrition data, nutrition food profiles, or life stages by default.
- Confirm cover image, functional wording, cooking steps, and any high-risk change before filling.

## Workflow

1. Confirm the current workspace is SevenKitchen.
2. Open the Web admin recipe list.
3. Stop if any login or credential state appears.
4. Search by the exact recipe name.
5. Enter the edit page only after confirming the target recipe.
6. Review existing page state before filling.
7. Load `references/sevenkitchen-recipe-editor-fields.md` for field rules.
8. If generating, reviewing, replacing, or uploading a cover image, load `references/cover-image-guidelines.md` first.
9. Fill low-risk fields and pause for required confirmations.
10. Run the final no-save review checklist.
11. Stop without saving and report filled fields, confirmed items, and remaining risks.

## Browser And API Use

Use browser automation for final page filling. Project code and read-only information may be used to understand field rules. Production write APIs are outside the default workflow and require explicit, separate user approval.

## Required Final Report

At the end, report:

- The target recipe that was filled.
- Fields filled or changed.
- User-confirmed items.
- Risks or unresolved blockers.
- A clear statement that the page is left unsaved for manual confirmation.

## Common Mistakes

- Treating near matches as the target recipe.
- Continuing through login screens.
- Writing functional claims from nutrition shape alone.
- Saying "完整均衡" when the nutrition report has gaps.
- Replacing existing design source without asking.
- Selecting substitute supplements below high confidence.
- Uploading unconfirmed images.
- Clicking save.
