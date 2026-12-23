# Flipbook sheets

Fire, smoke and explosion flipbooks from Unity Labs, "Free VFX image sequences and flipbooks" (Thomas Iche, Unity Technologies, 28 Nov 2016):
https://unity.com/blog/engine-platform/free-vfx-image-sequences-flipbooks

The page releases them under CC0 (https://creativecommons.org/publicdomain/zero/1.0/), in its words "some of these sequences",
without marking any as excluded. Downloaded 2026-12-15 from unity3d.com/files/labs/downloads/vfx/assets01/ and converted from TGA
to WebP. The file name gives the grid: `_16x4` is 16 columns by 4 rows, frames read left to right, top to bottom.

What is here, and what the effects lab does with each (clip names are those in `src/app/dev/table-fx/particles.ts`):

| File | Pixels | Clip | Used for |
| --- | --- | --- | --- |
| Flame03_16x4.webp | 1024 x 512, as downloaded | `flame` | Pyre: tongues of flame on the burn front |
| SmallFlame01_16x4.webp | 1024 x 512, halved from 2048 x 1024 | `lick` | Pyre: the smaller flames |
| WispySmoke01_8x8.webp | 1024 x 1024, as downloaded | `wispy` | Smoke of Pyre, Ash and Shatter; also the old "Unity sheets" smoke |
| CandleSmoke01_20x4.webp | 1024 x 512, as downloaded | `wisp` | Pyre: the one wisp left over the scorch mark |
| Explosion02_5x5.webp | 1024 x 1024, as downloaded | `blast` | Board wipe: one explosion, brightness only |
| Explosion01-light_5x5.webp | 1024 x 1024, as downloaded | `hit` | Shatter: the hit, brightness only; also the old "Unity sheets" burst |

Changed on 2026-12-15: SmallFlame01 was halved (resized with premultiplied alpha, WebP quality 88). Flame02_16x4, WispySmoke02_8x8
and DiscSmoke01_16x4 were downloaded with the others and removed because nothing uses them (DiscSmoke01 is a rising column, not
the ground ring it was wanted for).

Used by the effects lab only. Check the licence again before these ship in the game.
