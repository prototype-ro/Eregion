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
