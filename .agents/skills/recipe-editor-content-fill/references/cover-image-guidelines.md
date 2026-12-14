# Cover Image Guidelines

## When To Use

Load this reference before generating, reviewing, or uploading a recipe cover image for the SevenKitchen Web admin recipe editor.

## Rules

- First version generates cover images only, not detail images.
- Same recipe series shares one cover across life stages.
- If current recipe already has a suitable cover, ask whether to keep or replace it.
- If another stage in the same series has a suitable cover, prefer reusing it.
- Generate a new cover only when the series has no suitable cover or the user asks to replace it.
- Show candidates to the user before upload.
- Upload only the confirmed image through the Web admin page.
- Do not save the page after upload.

## Visual Style

- Photorealistic food photography.
- 16:9 horizontal cover.
- Unified SevenKitchen style: real, clean, soft, natural, warm daylight, low saturation.
- Flexible scene: bowl, plate, finished food, ingredient-and-finished-food composition, simple tabletop, or soft studio scene.
- Leave clean negative space in the bottom-left for the overlaid cover title.
- No text, logo, watermark, medical scene, medicine, treatment imagery, recovery comparison, or unrelated main ingredients.

## Prompt Template

```text
Create a photorealistic 16:9 recipe cover image for a premium fresh dog food recipe series.

Subject: a fresh dog food presentation featuring the recipe series' core ingredients: {main_proteins} and {supporting_ingredients}.
Scene: natural, clean, premium fresh-food presentation. The exact setting can be a bowl, plate, ingredient-and-finished-food composition, simple tabletop, or soft studio scene.
Composition: horizontal wide cover image with clean negative space in the bottom-left area for an overlaid title. Do not place important food details in the bottom-left.
Style: realistic food photography, fresh homemade texture, gentle natural light, unified SevenKitchen visual style.
Color tone: warm natural light, soft low-saturation colors, clean neutral background, food colors should look real and appetizing.
Series rule: suitable as one shared cover for all life stages in the same recipe series; avoid age-specific props or stage-specific visual cues.
Constraints: no text, no logo, no watermark; show only ingredients actually used in this recipe series; no medical, pharmaceutical, veterinary clinic, treatment, or recovery imagery.
Avoid: cartoon style, dark moody lighting, harsh advertising colors, unrelated ingredients, cluttered composition, luxury restaurant plating that feels unsuitable for dog food.
```

## Local Asset Handling

- Keep a local copy of the confirmed image.
- Use a filename containing the recipe series name when possible.
- Report the final local path and upload result.
- If upload fails, stop and explain; do not pretend the cover is complete.
