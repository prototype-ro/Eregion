# Kaalia terrace — arena props (first pipeline test)

Props for the game table on a citadel terrace at sunset: marble, gold, warm light. Each prop is a
binary glTF (`.glb`) for the three.js client, with textures embedded as JPEG.

- Units: metres (1 unit = 1 m). **+Y up**. Origin at the base centre of each prop.
- One baked 1024×1024 texture set per prop: base colour (ambient occlusion multiplied in at 35 %),
  tangent-space normal, and a packed ORM map (R occlusion, G roughness, B metalness).
- Everything is built by the scripts in `scripts/` and can be rebuilt from scratch.

## Props

| File | What | Size (m, W × H × D) | Triangles | GLB |
|---|---|---|---|---|
| `glb/brazier.glb` | Gold bowl on a stone foot; empty node `flame` at y = 0.31 marks where the fire goes | 0.32 × 0.35 × 0.32 | 1,008 | 355 KB |
| `glb/column.glb` | Marble column segment, gold-banded capital | 0.44 × 1.20 × 0.44 | 1,336 | 275 KB |
| `glb/column_broken.glb` | Broken variant (fractured shaft, no capital) | 0.42 × 0.67 × 0.42 | 612 | 225 KB |
| `glb/balustrade.glb` | 1 m balustrade section, five balusters; ends are square and tile end to end along X | 1.00 × 0.95 × 0.19 | 1,812 | 289 KB |
| `glb/banner.glb` | Banner on a pole. Two meshes: `banner` (pole, foot, crossbar) and `banner_cloth` (10 × 16 subdivided plane, material `banner_cloth`, double-sided, hangs on the +Z side) | 0.74 × 2.18 × 0.28 | 888 | 209 KB |
| `glb/life_d20.glb` | Spin-down d20 life die: marble with raised gold numerals, consecutive numbers on adjacent faces | 0.030 × 0.027 × 0.029 | 655 | 221 KB |
| `glb/life_dial.glb` | Brass life dial with a dark wood face, centre knob and pointer | 0.092 × 0.022 × 0.093 | 748 | 181 KB |
| `glb/deck_box.glb` | Dark wood deck box, gold band at the lid seam, clasp on the +Z side | 0.072 × 0.100 × 0.075 | 432 | 205 KB |

All props are under 3,000 triangles and under 1.5 MB. Exact figures and timings are in
`build_report.json`. Previews (800 × 800, three-quarter view, warm sun plus sky light) are in
`previews/`; `previews/group.png` shows every prop with a card-sized (0.063 × 0.088 m) and a
playmat-sized (0.61 × 0.356 m) rectangle for scale, and two balustrade sections tiled end to end.

Front-facing note: props were modelled facing Blender −Y, which becomes **+Z** in the glTF.

## Rebuild

Requires Blender 5.3 (built with 5.3.1) and, for GPU baking, an NVIDIA card (OptiX or CUDA; falls
back to CPU).

```
# 1. Source textures (CC0, about 46 MB, not committed). Existing files are skipped.
blender --background --factory-startup --python scripts/fetch_textures.py -- <sources_dir>

# 2. Build, bake, export and render previews (all props, about 75 s on an RTX 2060 SUPER)
blender --background --factory-startup --python scripts/build.py -- --sources <sources_dir>

# One or more props only, without the group shot
blender --background --factory-startup --python scripts/build.py -- --sources <sources_dir> --props brazier,banner --no-group
```

Keep the `--python` path short on Windows (very long paths fail to open).

- `scripts/kt_common.py` — geometry helpers (lathe, bevelled boxes), source materials, Cycles baking,
  glTF export, preview rendering.
- `scripts/build.py` — the props, the group shot and the build report.
- `scripts/fetch_textures.py` — downloads the texture sets listed in `SOURCES.json`.

## Sources and licences

See `SOURCES.json`. All textures are CC0 (Poly Haven, ambientCG). The d20 numerals use glyph
outlines from Blender's built-in Inter font (SIL OFL 1.1), converted to mesh.

## Known limits of this first pass

- The life dial has no printed numbers; the d20 numerals are low-resolution, angular glyphs.
- Source textures are box-projected before baking, so faint seams can show on round parts (column
  shafts, d20 bevels).
- The broken column has a smooth, wavy fracture rather than a rough break surface.
- The previews use a flat blue sky colour plus a warm sun lamp, not a physical sky.
