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