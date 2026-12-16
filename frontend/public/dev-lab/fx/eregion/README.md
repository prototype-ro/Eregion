# Eregion FX flipbooks

Rendered by us, owned. No third-party textures or footage.

## Dust impact (card slammed onto the ground)

| File | What |
| --- | --- |
| `DustImpactTop.png` | Top view, orthographic, straight down |
| `DustImpactSide.png` | Low side view, orthographic, 25° above the ground, looking at a long side of the card |
| `DustImpactTop_preview.png`, `DustImpactSide_preview.png` | Frame 14 of each, 2x, over dark grey (for judging only) |

- **Frames:** 48, at 40 fps (1.2 s). Frame 1 is one frame after the card lands. The dust is fully gone by frame 45; frames 46-48 are empty.
- **Sheet:** 2048 x 1536, 8 columns x 6 rows of 256 x 256 cells, read left to right, top to bottom.
- **Pixels:** PNG, 8-bit RGBA, **straight (not premultiplied) alpha**, transparent background.
- **Colour:** neutral light grey dust (albedo 0.8, Standard view transform). Lit and shaded are baked in
  (key light from the side at 40° elevation, weak fill), so tint it by multiplying in the game.
  The whole clip is tintable; nothing in it has baked colour.
- **Card placement:** the card itself is not rendered. In the top view the card (0.88 x 0.63, long side
  horizontal) covers about 58 x 41 px, centred at pixel (120, 139) from the top-left. In the side view the
  card's centre on the ground is at about pixel (120, 136). Early frames have an empty card-shaped hole in
  the middle (where the card lies). From about frame 12 the settling dust drifts back over that spot, so draw
  the card over the effect or let the dust cover it.
- **Spread:** about 4 card widths across at its widest (frames 20-28). It rolls out low along the ground,
  the long sides throw further than the short ones, then it sinks and fades.

### How it was made

Blender 5.3.1, Mantaflow gas simulation, rendered in Cycles (GPU, 96 samples, denoised).

- The card is a moving collision obstacle that falls from 0.45 m at full speed and lands slightly tilted
  (one long side first), onto a thin dust layer on the ground (lumpy density from a clouds texture).
  The air it pushes out is what blows the dust along the floor. A plain outward ring emitter does not work
  in Mantaflow: the pressure solve removes radial emitter velocity.
- Domain 4.2 x 4.2 m, ceiling 0.55 m, resolution 160 with 2x noise upres. Heavy dust: density buoyancy
  -0.8, heat 0, vorticity 0.4. Dissolve 42 frames, plus a scripted fade from frame 18 to 46 so the clip
  always ends empty.
- Volume: Principled Volume, colour 0.8, anisotropy 0.25. Dust that the solver traps inside the card
  obstacle is masked out in the shader.

The scene, scripts and simulation cache are kept off git on the render PC.

## Spells: dark magic, lightning, freeze

Each kind has two clips: a looping **projectile** and a one-shot **impact**, rendered from above (`...ImpactTop`)
and from 25° above the ground (`...ImpactSide`). Same format as the dust: 256 x 256 cells, 8 columns, read left
to right and top to bottom, 8-bit RGBA PNG with **straight (not premultiplied) alpha**, 40 fps, transparent
background. Each sheet has a `_preview.png` of one frame at 2x over dark grey, for judging only.

| Sheet | Frames | Grid | Length | Loops |
| --- | --- | --- | --- | --- |
| `DarkProjectile.png` | 32 | 8 x 4 | 0.8 s | yes, seamless |
| `DarkImpactTop.png`, `DarkImpactSide.png` | 40 | 8 x 5 | 1.0 s | no; empty at the end |
| `LightningProjectile.png` | 32 | 8 x 4 | 0.8 s | yes, seamless |
| `LightningImpactTop.png`, `LightningImpactSide.png` | 32 | 8 x 4 | 0.8 s | no; empty at the end |
| `FreezeProjectile.png` | 32 | 8 x 4 | 0.8 s | yes, seamless |
| `FreezeImpactTop.png`, `FreezeImpactSide.png` | 48 | 8 x 6 | 1.2 s | no; empty at the end |

**Projectiles** are side-on and travel to the right. The head sits at about pixel (219, 128) for dark and freeze
and (223, 128) for lightning; the trail runs left from it. Stretch and rotate the cell along the flight path,
with the head leading.

**Impacts:** the target is at the centre of the top-view cell (128, 128). In the side views the target's spot
on the ground is at about (128, 160) for dark, (128, 200) for lightning and (128, 145) for freeze.

### What is baked colour and what is tintable

- **Dark magic:** all baked. Inky near-black smoke (lit, so it has form) with a faint deep-violet glow inside;
  the impact engulfs the target, swirls and collapses inward with the glow at its core, then a few dark wisps
  linger and fade. Darkening or hue-shifting it works; multiplying by a light tint will not lighten it.
- **Lightning:** all baked, slightly bluish white. The bolts switch between 4 branch shapes (projectile) or
  3 shapes (impact strike) and flicker in brightness. The impact has a one-frame dim leader, a forked strike
  onto the ground for 7 frames, a blown-out ground flash that decays over about 10 frames, and sparks
  scattering low that are gone by about frame 23. A soft cool glow is baked in around the bright parts and extends
  the alpha. It looks best with additive or screen blending; normal alpha blending also works.
- **Freeze:** the mist is near-neutral white (0.92 to 0.96) and **tintable**: multiply by the cold blue you
  want. The ice shards and crystals are **baked** pale blue. The impact bursts frost outward along the ground
  in a rough ring, ice crystals grow in spiky clusters from the centre outward over about 10 frames, hold,
  then shrink away while the mist settles and fades.

### How they were made

Blender 5.3.1, Cycles (GPU, 96 samples, denoised), Standard view transform, key light from the side at 40°
plus a weak fill. Smoke and mist are procedural volumes (domain-warped noise shaped by distance fields)
driven frame by frame from Python, not fluid simulations, so the loops are exact: the pattern scrolls back
along the trail and crossfades between two offset copies. Lightning is procedural branching geometry with
emission; its glow is added after rendering. Ice shards are small faceted meshes.

The scenes and scripts are kept off git on the render PC.

## v2: lit by the game, card-aware

All v1 files above are unchanged; every v2 file has `_v2` in its name. Sheets are 8 columns, read left to right and
top to bottom, **straight alpha**, 8-bit **linear** PNG (no sRGB curve), nothing within 4 px of any cell edge
(a 4 px zero border with a 10 px soft ramp is enforced; how much was trimmed is in the pack notes). The card
(0.63 x 0.88 units, long side up in the top view and pointing away from the camera in the side views) was in the
scene as a holdout. Side views exist at 34 and 23 degrees camera pitch and are split into `...Back` (behind a
vertical plane through the card centre, square to the camera) and `...Front`: draw Back, then the card, then Front.

### Channel packing

- **Six-way lightmaps** (smoke, mist, dust, orbs): `_A`: R = lit from +X (screen right), G = from +Y (screen up),
  B = from +Z (from the camera side), A = alpha. `_B`: R = from -X, G = from -Y, B = from -Z (from behind),
  A = emission (dark magic, orbs) or thickness (dust, frost mist: optical depth, 1 = alpha 0.98).
  Each channel is how bright the volume is when a single white directional light comes from that side; values are
  normalised per clip (all views of one clip share the scale) and already divided by alpha. No light, ambient or
  colour is baked in: shade with the scene sun and multiply by the smoke colour.
- **Emission** (sheet B alpha) is premultiplied/additive intensity. Dark magic's emission is neutral white-hot: map it
  through a ramp (dark colour at low values, saturated green or purple in the middle, near-white at the top). The
  `_preview_green` and `_preview_purple` images show that look.
- **Ice crystals** (freeze): `_C`: RGB = camera-space normal * 0.5 + 0.5 (X right, Y up, Z toward the camera),
  A = alpha. `_D`: R = roughness, G = specular mask, B = glint emission (additive, sparkles), A = alpha. Ice colour
  is not baked; a pale blue base (about 0.75, 0.88, 1.0) lit with the sun and the normal works.
- **Lightning ground hit**: emission only. RGB = emitted light (baked bluish white flash, warm sparks, soft glow
  included), A = brightest channel; draw additively.
- **Shadow** (`...Shadow_v2.png`, 128 px cells, single channel): opacity of the effect seen from a light 12 degrees off
  vertical, for darkening the ground under it. Same frame count and layout as the clip; card centre at the cell
  centre, same scale as the top view. (Blender's shadow catcher ignores volume shadows, so this is the effect's
  alpha seen from the light, not a caught shadow.)

### Clips

- **Dark magic** `DarkImpact` (30 fps, 56 frames, 1.87 s): frames 1-3 a glowing ring gathers inward onto the card's
  edges, frames 3-14 smoke seeps from all four edges and creeps inward over the card (staying low, under half a
  card height) with a bright front edge and veins, then a low dark haze with glowing seams, wisps and rising motes
  for about 1.3 s, fading over the last 15 frames. `DarkOrb` (30 fps, 16 frames, seamless loop): bright core
  with dark wisps; the game draws the trail.
- **Dark card mask** `DarkCardMask_v2.png`: 512 x 716 cells (the card face), 24 frames, 8 x 3, RGB:
  R = how far the darkness has crept in from the card frame (1 at the frame, falling to 0 at the front),
  G = the bright advancing front edge, B = veins, cracks, two rune bands and a central sigil, revealed behind the
  front. Play it alongside the first 24 frames of the impact (same 30 fps), then hold its last frame while
  the haze lasts.
- **Freeze** `FreezeImpactCrystals` + `FreezeImpactMist` (30 fps, 48 frames, 1.6 s): 52 crystals grow along the
  card outline over the first ~10 frames (random twist, tilted outward 20-50 degrees, mostly small), hold with
  glints, then shatter from about frame 34: fragments fly out, bounce once and shrink away by frame 47. Low mist
  bursts out along the ground, drifts and fades. Draw crystals, then mist, per layer. `FreezeOrb` (16-frame
  loop): mist shell with a cold emissive core.
- **Frost** `FrostCardMask_v2.png` (card face, 512 x 716, 24 frames, 8 x 3): R = frost coverage creeping in from the
  frame in crystal grains, G = bright grain edges near the front. `FrostDecal_v2.png`: one 512 px top-view image
  of frost and feathery dendrites around the card outline, 1.7 x 1.7 units, card centred (baked pale blue-white,
  straight alpha); leave it on the ground after the impact.
- **Dust** `DustImpactV1..V3` (40 fps, 48 frames, 1.2 s): three variants (different seed and blow direction).
  The front reaches about 75% of its radius by frame 4 and then slows (r = r_max (1 - e^(-t / 0.08 s))), peak
  spread about 2.3 card lengths across, soft feathered edge, alpha peaks around 0.5-0.6.
- **Lightning** `LightningImpact` (40 fps, 32 frames, 0.8 s): ground hit only (draw the bolt live): an irregular
  flash with filaments, restrikes on frames 4 and 8, and sparks with motion streaks that bounce once under gravity.
  `LightningImpact_v2.csv`: per frame the flash brightness (0-1) and the strike point (units from the card centre,
  and pixels in the top view), for syncing the live bolt and scene light. `LightningScorch1_v2.png` and
  `LightningScorch2_v2.png`: 512 px top-view branching burn decals, 1.3 x 1.3 units, centred on the strike.
  `LightningStrips_v2.png`: 8 bolt strips of 1024 x 64 stacked vertically, ends fading inside the frame, RGB
  bluish white, A = glow.

Top views are 256 px cells: at 384 px the dark-magic sheets came out at 11.8 MB, so they were downsampled; the
lightning top view stays at 384 px. The largest sheet is about 5.1 MB.

How they were made: Blender 5.3.1 Cycles, procedural volumes driven per frame from Python (no fluid
simulations, so timing is exact and loops are seamless), six directional lights in separate light groups
rendered to 16-bit EXR, packed with numpy. Scenes and scripts stay off git on the render PC.

### Dark magic

| Sheet base | Frames | Grid | Cell | fps | View | Anchor | MB |
|---|---|---|---|---|---|---|---|
| `DarkImpactTop_v2` | 56 | 8x7 | 256 px | 30 | top | card centre (128, 128), card 100 x 139 px | 5.1 / 5.2 |
| `DarkImpactSide34Front_v2` | 56 | 8x7 | 256 px | 30 | 34 deg | card centre on the ground at (128, 151), card 108 px wide | 3.7 / 3.6 |
| `DarkImpactSide34Back_v2` | 56 | 8x7 | 256 px | 30 | 34 deg | card centre on the ground at (128, 151), card 108 px wide | 3.0 / 3.0 |
| `DarkImpactSide23Front_v2` | 56 | 8x7 | 256 px | 30 | 23 deg | card centre on the ground at (128, 153), card 108 px wide | 3.1 / 3.0 |
| `DarkImpactSide23Back_v2` | 56 | 8x7 | 256 px | 30 | 23 deg | card centre on the ground at (128, 153), card 108 px wide | 2.8 / 2.8 |
| `DarkOrb_v2` | 16 | 8x2 | 256 px | 30 | 0 deg | orb centre (128, 128), seen from the side; looks the same from any side | 0.9 / 0.9 |

### Freeze

| Sheet base | Frames | Grid | Cell | fps | View | Anchor | MB |
|---|---|---|---|---|---|---|---|
| `FreezeImpactMistTop_v2` | 48 | 8x6 | 256 px | 30 | top | card centre (128, 128), card 91 x 127 px | 4.0 / 4.6 |
| `FreezeImpactMistSide34Front_v2` | 48 | 8x6 | 256 px | 30 | 34 deg | card centre on the ground at (128, 141), card 100 px wide | 2.5 / 2.7 |
| `FreezeImpactMistSide34Back_v2` | 48 | 8x6 | 256 px | 30 | 34 deg | card centre on the ground at (128, 141), card 100 px wide | 2.1 / 2.3 |
| `FreezeImpactMistSide23Front_v2` | 48 | 8x6 | 256 px | 30 | 23 deg | card centre on the ground at (128, 143), card 100 px wide | 2.0 / 2.2 |
| `FreezeImpactMistSide23Back_v2` | 48 | 8x6 | 256 px | 30 | 23 deg | card centre on the ground at (128, 143), card 100 px wide | 1.8 / 2.0 |
| `FreezeImpactCrystalsTop_v2` | 48 | 8x6 | 256 px | 30 | top | card centre (128, 128), card 91 x 127 px | 0.4 / 0.5 |
| `FreezeImpactCrystalsSide34Front_v2` | 48 | 8x6 | 256 px | 30 | 34 deg | card centre on the ground at (128, 141), card 100 px wide | 0.2 / 0.2 |
| `FreezeImpactCrystalsSide34Back_v2` | 48 | 8x6 | 256 px | 30 | 34 deg | card centre on the ground at (128, 141), card 100 px wide | 0.2 / 0.2 |
| `FreezeImpactCrystalsSide23Front_v2` | 48 | 8x6 | 256 px | 30 | 23 deg | card centre on the ground at (128, 143), card 100 px wide | 0.2 / 0.2 |
| `FreezeImpactCrystalsSide23Back_v2` | 48 | 8x6 | 256 px | 30 | 23 deg | card centre on the ground at (128, 143), card 100 px wide | 0.2 / 0.2 |
| `FreezeOrb_v2` | 16 | 8x2 | 256 px | 30 | 0 deg | orb centre (128, 128), seen from the side; looks the same from any side | 0.8 / 0.8 |

### Dust

| Sheet base | Frames | Grid | Cell | fps | View | Anchor | MB |
|---|---|---|---|---|---|---|---|
| `DustImpactV1Top_v2` | 48 | 8x6 | 256 px | 40 | top | card centre (128, 128), card 58 x 80 px | 4.2 / 4.9 |
| `DustImpactV1Side34Front_v2` | 48 | 8x6 | 256 px | 40 | 34 deg | card centre on the ground at (128, 142), card 60 px wide | 2.0 / 2.3 |
| `DustImpactV1Side34Back_v2` | 48 | 8x6 | 256 px | 40 | 34 deg | card centre on the ground at (128, 142), card 60 px wide | 1.9 / 2.1 |
| `DustImpactV1Side23Front_v2` | 48 | 8x6 | 256 px | 40 | 23 deg | card centre on the ground at (128, 144), card 60 px wide | 1.6 / 1.9 |
| `DustImpactV1Side23Back_v2` | 48 | 8x6 | 256 px | 40 | 23 deg | card centre on the ground at (128, 144), card 60 px wide | 1.6 / 1.9 |
| `DustImpactV2Top_v2` | 48 | 8x6 | 256 px | 40 | top | card centre (128, 128), card 58 x 80 px | 4.2 / 4.9 |
| `DustImpactV2Side34Front_v2` | 48 | 8x6 | 256 px | 40 | 34 deg | card centre on the ground at (128, 142), card 60 px wide | 2.2 / 2.5 |
| `DustImpactV2Side34Back_v2` | 48 | 8x6 | 256 px | 40 | 34 deg | card centre on the ground at (128, 142), card 60 px wide | 1.7 / 2.0 |
| `DustImpactV2Side23Front_v2` | 48 | 8x6 | 256 px | 40 | 23 deg | card centre on the ground at (128, 144), card 60 px wide | 1.8 / 2.0 |
| `DustImpactV2Side23Back_v2` | 48 | 8x6 | 256 px | 40 | 23 deg | card centre on the ground at (128, 144), card 60 px wide | 1.5 / 1.7 |
| `DustImpactV3Top_v2` | 48 | 8x6 | 256 px | 40 | top | card centre (128, 128), card 58 x 80 px | 4.2 / 5.0 |
| `DustImpactV3Side34Front_v2` | 48 | 8x6 | 256 px | 40 | 34 deg | card centre on the ground at (128, 142), card 60 px wide | 2.0 / 2.3 |
| `DustImpactV3Side34Back_v2` | 48 | 8x6 | 256 px | 40 | 34 deg | card centre on the ground at (128, 142), card 60 px wide | 1.9 / 2.3 |
| `DustImpactV3Side23Front_v2` | 48 | 8x6 | 256 px | 40 | 23 deg | card centre on the ground at (128, 144), card 60 px wide | 1.7 / 1.9 |
| `DustImpactV3Side23Back_v2` | 48 | 8x6 | 256 px | 40 | 23 deg | card centre on the ground at (128, 144), card 60 px wide | 1.7 / 2.0 |

### Lightning

| Sheet base | Frames | Grid | Cell | fps | View | Anchor | MB |
|---|---|---|---|---|---|---|---|
| `LightningImpactTop_v2` | 32 | 8x4 | 384 px | 40 | top | card centre (192, 192), card 142 x 199 px | 1.4 |
| `LightningImpactSide34Front_v2` | 32 | 8x4 | 256 px | 40 | 34 deg | card centre on the ground at (128, 170), card 101 px wide | 0.3 |
| `LightningImpactSide34Back_v2` | 32 | 8x4 | 256 px | 40 | 34 deg | card centre on the ground at (128, 170), card 101 px wide | 0.3 |
| `LightningImpactSide23Front_v2` | 32 | 8x4 | 256 px | 40 | 23 deg | card centre on the ground at (128, 175), card 101 px wide | 0.3 |
| `LightningImpactSide23Back_v2` | 32 | 8x4 | 256 px | 40 | 23 deg | card centre on the ground at (128, 175), card 101 px wide | 0.2 |

