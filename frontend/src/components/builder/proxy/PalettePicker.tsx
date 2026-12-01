"use client";

import { MAX_PALETTE, PRESETS, SWATCHES, hexOf, toggleColour } from "@/lib/palettes";
import { btn } from "@/lib/ui";

interface Props {
  palette: string[];
  background: string;
  onChange: (palette: string[], background: string) => void;
}

function Dot({ hex }: { hex?: string }) {
  return <span aria-hidden className="inline-block size-3.5 shrink-0 rounded-full border border-line" style={{ background: hex ?? "transparent" }} />;
}

/**
 * Up to three colours and a background colour. The engine builds the composition around them: the background is the field that
 * fills most of the frame, the palette the light, materials and accent.
 */
export function PalettePicker({ palette, background, onChange }: Props) {
  return (
    <section aria-label="Colours" className="flex flex-col gap-3 rounded-3xl border border-line p-4">
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm text-muted">Colours (optional)</span>
        {(palette.length > 0 || background) && (
          <button type="button" className={btn.quiet} onClick={() => onChange([], "")}>
            Clear
          </button>
        )}
      </div>

      <div className="flex flex-wrap gap-2">
        {PRESETS.map((preset) => {
          const active = preset.background === background && preset.palette.join() === palette.join();
          return (
            <button
              key={preset.name}
              type="button"
              aria-pressed={active}
              onClick={() => onChange(active ? [] : preset.palette, active ? "" : preset.background)}
              className={`flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs ${active ? "border-ink text-ink" : "border-line text-muted hover:text-ink"}`}
            >
              <span className="flex -space-x-1">
                {[...preset.palette, preset.background].map((colour) => (
                  <Dot key={colour} hex={hexOf(colour)} />
                ))}
              </span>
              {preset.name}
            </button>
          );
        })}
      </div>

      <div className="flex flex-col gap-1.5">
        <span className="text-xs text-muted">
          Palette, up to {MAX_PALETTE}: {palette.length ? palette.join(", ") : "none"}
        </span>
        <div className="flex flex-wrap gap-1.5">
          {SWATCHES.map((swatch) => (
            <button
              key={swatch.name}
              type="button"
              aria-pressed={palette.includes(swatch.name)}
              title={swatch.name}
              onClick={() => onChange(toggleColour(palette, swatch.name), background)}
              className={`flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs ${palette.includes(swatch.name) ? "border-ink text-ink" : "border-line text-muted hover:text-ink"}`}
            >
              <Dot hex={swatch.hex} />
              {swatch.name}
            </button>
          ))}
        </div>
      </div>

      <label className="flex items-center gap-2.5 text-sm">
        <span className="text-xs text-muted">Background</span>
        <Dot hex={hexOf(background)} />
        <select
          value={background}
          onChange={(event) => onChange(palette, event.target.value)}
          className="min-h-9 flex-1 rounded-xl border border-line bg-surface px-3 text-[13px] text-ink [@media(pointer:coarse)]:min-h-11"
        >
          <option value="">Let the engine choose</option>
          {SWATCHES.map((swatch) => (
            <option key={swatch.name} value={swatch.name}>
              {swatch.name}
            </option>
          ))}
        </select>
      </label>
    </section>
  );
}
