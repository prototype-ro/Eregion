# MTG Land Card Art

A land has no actor. The subject is a place, so the failures are different from creature art: the generator invents a hero figure, picks a generic postcard view, or splits a dual land into two halves. This skill is the method for avoiding that.

## Step 1: Name the kind of land

The kind decides the composition. Decide it from the type line and rules text before writing anything.

1. **Basic** (one land type). Iconic and specific. A generic "swamp" fails; one named landmark in one named place succeeds.
2. **Dual, tri, or any-colour land.** The land is where two or three kinds of mana meet. Real duals (Taiga, Tropical Island, Underground Sea) blend via one continuous landform — elevation (volcanic rock shading into pine forest with no hard line), depth (a cave mouth framing an underground ocean, both colors at the same depth), or a natural edge (a beach, a cave mouth) — a literal vertical dividing seam is only occasionally right, not the default. Each colour keeps its own light.
3. **Utility land** (it does something: draws, fetches, makes tokens, protects). The ability becomes a physical feature of the place — but that feature can be architecture repurposing an existing structure (a channel cut into arena stone, Cephalid Coliseum) or an absence/scar (a cracked dead plain, Wasteland) just as validly as a running mechanism (a spring that refills, a forge that never cools). Show the feature as the place itself, not a sign explaining it. Small-scale human activity (dockhands, cranes, lantern light — Rishadan Port) is allowed as atmosphere for trade/utility lands, not just a single tiny scale-figure.
4. **Manland / creature-land.** A place at the moment it starts to wake. Real manland art (Celestial Colonnade, Creeping Tar Pit, Raging Ravine) almost never shows any limb or face at all — just unusual light or a disturbed surface with a charged, expectant atmosphere. Default to that; "terrain forming limbs or a face of stone at the edges" is one option, not the safer default, and risks reading as kitsch.
5. **Legendary or named land.** One landmark with a history, shown the way a map would remember it — though a legendary land tied to a set's story may instead show an active one-time event (a siege, a fire, a battle) rather than a calm historical view, when the flavor calls for it.

## Step 2: Let the mana colour set the vocabulary

Translate each colour into the deck's own lore terms, not stock fantasy.

- White: ordered, sun-washed, steps and terraces, bleached stone, open sky.
- Blue: water, glass, tide, reflection, mist, drifting islands.
- Black: crypt, bog, ash, bone, stagnant water, low light from below.
- Red: ridge, ember, forge, volcanic seams, heat shimmer, hard shadows.
- Green: overgrowth, roots, canopy, shafts of light, life reclaiming ruin.
- Colourless: a wound in the world, a shrine, a machine, a place with no horizon colour.

If the lore has regions or tiers, place the land in one of them and use that tier's materials and signature colour.

## Step 3: Compose in portrait, in layers

Cards are 5:7, so the landscape is tall, not wide. Build it in three bands.

- **Top:** sky or ceiling. Expendable space, since the title bar covers it. State the sky and the time of day explicitly.
- **Middle:** the one landmark, the focal point, in the vertical middle band.
- **Bottom:** foreground that leads the eye in (a path, a shoreline, a root, a ledge) and is expendable, since the text box covers it.

Say "wide establishing shot, seen from a high ledge" or similar. For most lands, never a character close-up or portrait framing — but basics are the exception: real printed basics (Forest, Swamp) are routinely a tight/intimate close-mid shot on one cluster of detail (a birch grove with no horizon, dead trees in black water) rather than a wide establishing shot. The ban is on a character close-up, not a landscape close-up.

An enclosed or crossover-themed land (a vault, a bridge, a chamber, a wreck) may replace the sky band with a ceiling or ambient-light band and skip the horizon entirely — still three layers, but interior ones.

## Step 4: One landmark, one weather, one light per colour

- One landmark. A second competing landmark weakens both.
- One weather and one time of day.
- One light source per colour of mana. A dual land has two lights that meet at a visible seam, with the landmark sitting on the seam. Name a warm anchor and a cool anchor so the image has contrast. A high-rarity/showcase dual may instead commit to one dominant eerie or otherworldly hue across the whole scene, with value/shape contrast (not a second light colour) doing the work — this is common in Expeditions-style treatments, especially for colorless or ominous lands. For any-colour or 5-colour lands, consider a single continuous rainbow/spectral gradient across the whole scene instead of two discrete anchors — one light source, cycling hue.
- Pair dark skies with a legible-detail instruction. Use both anchors together ("storm sky, never flat black, never washed out") or the generator drifts to one extreme.

## Step 5: Give it scale and history

- Atmospheric perspective: far layers paler and bluer than near ones.
- Scale cues that are not people: a bridge, a tower, a tree line, a boat, a hanging sign or carved mark.
- Wear and use: worn steps, old toll markers, scorch lines, high-water marks.
- A figure is optional. For most lands, if one is wanted, it is one tiny figure for scale only, never in the foreground and never the subject — except trade/utility lands, where small-scale human activity as atmosphere is allowed (see Step 1.3), and legendary/social or guarded lands (a gate, an inn, a sanctuary), where one or two figures in mid-stride approaching or entering the landmark's threshold are allowed at legible but secondary scale — still not the subject or in the foreground. A non-human figure (a corpse, a half-buried creature) can also stand in for the landmark itself on horror- or graveyard-themed black lands.
- An atmosphere/particulate layer (fog, embers, spores, heat shimmer) unifies the three bands in most real printed land art — name one explicitly.

## Step 6: Prompt mechanics

- Open with the place and the shot, in one flowing paragraph of concrete nouns.
- End with the closing suffix: `--ar 5:7`, then a `--no` list. Do not put a comma between the last phrase and `--ar`.
- Build `--no` from the failure this land is most likely to hit:
  - Any land: `close-up portrait, character in the foreground, crowd, modern buildings, text`.
  - Dark land: `flat black sky, washed-out sky`.
  - Dual land: `split screen, hard vertical divide, two separate images`.
  - Manland: `full creature body, face, limbs fully formed, humanoid silhouette`.
- State the colour of the sky, the water and each light by name. An unnamed light collapses into the main colour.

## Common failures and the fix

| Failure | Fix |
|---|---|
| A hero figure appears in the foreground | Say "no figures" or "one tiny figure for scale only", and add `character in the foreground` to `--no` |
| The land is a generic postcard | Pick one named landmark with a history |
| A dual land reads as two halves | Describe a transition seam and put the landmark on it |
| Everything is the same colour | Name one warm and one cool anchor |
| The sky is flat black or washed out | State both anchors together |
| A utility land is only scenery | Show its ability working as a physical feature of the place |
