# MTG Card Prompt Build

Methodology for turning a Magic: The Gathering card (real or reskinned) into a strong Midjourney prompt, distilled from extensive live iteration across many cards. This is process knowledge, not a specific deck's lore — see a separate worldbuilding/lore skill for that.

## 1. Always start from the mechanic, translated into a witnessed moment

Read the card's oracle text first. Don't describe "a demon" or "an angel" — ask: if this mechanic happened once, physically, in front of someone, what would they see? A mana rock's story is the moment it was found, not the rock. A removal spell is the instant something gets destroyed, not a generic magic blast.

## 2. Personality before visual, every time

This is the single highest-leverage lesson from this process. Before deciding any accessory, pose, or color, state the character's emotional register in one sentence: who are they, what do they want, how do they feel about what their mechanic does?

Designs that started from "what does the mechanic look like" (a library for a card-search effect, a chest-cavity door for a creature-producing effect) were repeatedly rejected as "not iconic enough" even when well-executed. Designs that started from a personality trait (certainty, grace, exhausted defiance, broker's patience) converged faster and landed better, because the signature visual detail falls naturally out of *who the character is*, not out of literally depicting the rules text.

If a design keeps getting rejected as generic or not-iconic despite good execution, suspect this step was skipped.

## 3. Exactly one signature detail, tied legibly to the mechanic

Pick ONE specific, unusual, mechanic-legible detail and let it carry the character. Don't stack two or three competing "interesting" elements (a split body AND a cracked weapon AND a background vignette) — they dilute each other and the image collapses into a generic portrait with none of them reading clearly.

Good examples of the pattern: a rune across one closed eyelid cycling through a full rainbow spectrum (mechanic: retrieve a card of any color); a gold coin suspended mid-fall above an open palm (mechanic: tax a spell unless paid); a lit lantern on a weapon-pile (mechanic: broker/deal-maker, environmental not on-body).

## 4. "Generic" is often structural, not a polish problem

A conventionally pretty/heroic archetype (an armored warrior-angel, a robed wizard) reads as generic no matter how much detail is added to armor or weapon, because the *silhouette itself* is the single most saturated trope in the genre. If a character is "supposed" to look mostly normal/whole (an unfallen or barely-touched being, for example), its interest has to come from something other than strangeness-of-body — a specific invented physical oddity that isn't corruption-coded (mirror-still eyes, living script on skin, a precise unusual gesture) — or from staging/setting/personality rather than silhouette.

Corrupted/monstrous characters get novelty "for free" from their wrongness. Whole/pristine characters need an equally specific invented hook, deliberately chosen, or they default to stock imagery.

## 5. Stop inventing when invention keeps failing — anchor to something real

If a from-scratch design fails repeatedly (generic results, accidental wrong-gender reads, weapon geometry collapsing), don't keep iterating blind. Two reliable fixes:

- **Modify an already-confirmed design.** Treat the new character as a deliberate variant/counterpart of one that already worked, and run a short questionnaire to define exactly what changes (one swapped companion/prop, one swapped accent color, one differentiating material).
- **Pull real reference images for specific ornate objects** (a sword hilt, a crown, a weapon) and describe those images literally, rather than continuing to invent language for them. This is not a lesser approach — treat it as a standard tool, not a last resort.
- **For an official/real card with existing art**, analyze the actual art in close, repeated detail — material, pose, what's held in which hand, exact color/light split — rather than inventing a new scene from a one-line impression of it. Re-examine the reference at full resolution whenever a correction references a detail you got wrong; don't guess from memory of an earlier glance.

## 6. Writing style: compact and clause-dense beats narrative prose

The prompts that converged fastest and rendered most reliably were tight, declarative, one-fact-per-clause — pose, one gesture, one accessory, palette, background, suffix — with no scene-setting narrative padding. Long flowing paragraphs describing mood and atmosphere diluted detail density and correlated with worse, more generic results. When a design keeps drifting, try rewriting it in the tighter register before changing the content.

## 7. Weapon/ornament geometry gotchas

- **Large single-blade weapons** need a named cross-section, a width anchor, named grip points, a resting/termination point, and asymmetry against a symmetric pose — otherwise blades collapse into shapeless slabs or giant scythes.
- **"Organic" vocabulary is dangerous even when structurally intended to be fine.** Words like curling, flowing, vine-like, forking, branching reliably read as nature-magic/wood-elf regardless of surrounding context. If an ornament should read as elegant-but-not-druidic, use geometric/architectural language instead: straight lines, diamonds, chevrons, faceted, angular.
- **Scale words need numeric or comparative anchors** ("no larger than a fist," "a few inches above the browline") or ornamental features (crowns especially) balloon toward a dramatic oversized default.
- **Left/right limb-binding instructions are unreliable.** Don't try to choreograph a pose by assigning specific actions to "left arm" vs "right arm" across many clauses — the model doesn't bind laterality consistently. Instead anchor to one strong, well-known real-world action archetype (a sprinter's forward lean, a rising/ascending pose) and describe only 2–3 supporting details.
- **Multi-headed or fused creatures**: a head described only by its position (e.g. "at the tail's end") is likely to get dropped. State explicitly that multiple heads must be clearly, fully depicted, and ideally give each head a distinct *active behavior* (one roaring, one breathing fire) rather than two similar passive states — distinct actions help both render.

## 8. Palette discipline

Cap at 2–3 named colors, and make sure there is genuine complementary/temperature contrast — not a single-hue gradient dressed up as three named shades. A design that drifts to all-warm (gold, amber, autumn) or all-cool with no counterpoint needs one explicitly named opposing-temperature element added back in (a patch of sky, a cold mist, a cool rim-light) — don't leave contrast to chance.

## 9. Multi-actor scenes: distinct color for any third element, explicit direction of force

When two characters are each acting on a shared third thing (a threat, an effect), that third element needs its own clearly distinct, separately-named color/substance — otherwise the model collapses it into whichever character's effect is already well-established in the prompt. State the direction of force explicitly when it matters ("erupts outward, pushing away, repelling back the direction it came from") — vaguer phrasing like "streams toward" reads as ambiguous or even as the character absorbing power inward instead of repelling it.

Also: named characters stay the clear focal point even when the setting is rich, but they do not fill the frame. On a full-art card, show the full figure at about half the frame height in the upper part of the picture, with the setting around it; a figure cropped at the knees or filling the frame edge to edge reads as a portrait, not card art.

## 10. Face and expression need explicit, specific instruction

"Calm" or "determined" alone reads as blank/lifeless. Specify a concrete micro-expression (furrowed brow, held-back tension, a private unguarded look) and explicitly state the face must be lit with no heavy shadow, or results drift toward generic heroic stares or unreadable faces.

## 11. Composition: actor and reactor, not portraiture

A lone figure performing an action, however dynamic, is still a portrait. A second presence (a reactor, a visible consequence, an environment visibly shaped by the mechanic) sells the stakes. But keep the total detail budget fixed — adding a reactor or a second vignette means *reducing* detail elsewhere, not stacking everything at once.

## 12. Standard closing suffix pattern

`--ar 5:7` for most creature-style card art, full subject contained with margin, never cropped. Build a `--no` negative list that targets the *specific failure mode last seen* (e.g. after a feminine-read failure: `low-cut neckline, exposed cleavage, feminine proportions`; after an oversized weapon: `oversized weapon, blade taller than figure`) rather than a generic boilerplate list.
