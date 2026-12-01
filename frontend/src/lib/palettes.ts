/**
 * Named colours for the proxy palette picker. Midjourney reads colour names, not hex codes, so every swatch is a name a painter
 * would use; the hex is only for showing the swatch.
 */
export interface Swatch {
  name: string;
  hex: string;
}

export const SWATCHES: Swatch[] = [
  // fire and gold
  { name: "blazing ember orange", hex: "#FF5A1F" },
  { name: "molten lava orange", hex: "#FF7A00" },
  { name: "fire red", hex: "#E10600" },
  { name: "blood crimson", hex: "#B00020" },
  { name: "molten gold", hex: "#FFB300" },
  { name: "Lórien gold", hex: "#F2C200" },
  { name: "candle amber", hex: "#FF9F1C" },
  // green
  { name: "ghostly Morgul green", hex: "#00E676" },
  { name: "toxic acid green", hex: "#7CFF00" },
  { name: "deep emerald", hex: "#00A86B" },
  // blue and cold
  { name: "spectral cyan", hex: "#00E5FF" },
  { name: "electric blue", hex: "#1E90FF" },
  { name: "deep sapphire", hex: "#1438C8" },
  { name: "ice blue glow", hex: "#7FDBFF" },
  { name: "white-hot light", hex: "#FFF7E0" },
  { name: "cold moonlight silver", hex: "#DDE6F0" },
  // violet
  { name: "amethyst violet", hex: "#9B30FF" },
  // dark fields and neutrals
  { name: "bone white", hex: "#F0E6CF" },
  { name: "storm slate", hex: "#34495E" },
  { name: "ash grey", hex: "#5E5A57" },
  { name: "blood-dark maroon", hex: "#3A000C" },
  { name: "abyssal teal", hex: "#03302E" },
  { name: "forest black-green", hex: "#06210F" },
  { name: "deep night blue", hex: "#0A1230" },
  { name: "smoke black", hex: "#141414" },
  { name: "pitch black", hex: "#050505" },
];

export interface PalettePreset {
  name: string;
  palette: string[];
  background: string;
}

/** Ready-made combinations in the deck's mood: saturated glowing colours on a dark field, each with a real warm/cool contrast. */
export const PRESETS: PalettePreset[] = [
  { name: "Mordor fire", palette: ["blazing ember orange", "molten lava orange", "pitch black"], background: "smoke black" },
  { name: "Minas Morgul", palette: ["ghostly Morgul green", "spectral cyan", "pitch black"], background: "abyssal teal" },
  { name: "Long Dusk storm", palette: ["white-hot light", "blazing ember orange", "storm slate"], background: "deep night blue" },
  { name: "Lórien dusk", palette: ["Lórien gold", "cold moonlight silver", "deep sapphire"], background: "deep night blue" },
  { name: "Blood moon", palette: ["blood crimson", "fire red", "bone white"], background: "pitch black" },
  { name: "Ice and ember", palette: ["ice blue glow", "electric blue", "blazing ember orange"], background: "deep night blue" },
  { name: "Mirkwood", palette: ["toxic acid green", "candle amber", "deep emerald"], background: "forest black-green" },
];

export const MAX_PALETTE = 3;

export function hexOf(name: string): string | undefined {
  return SWATCHES.find((swatch) => swatch.name === name)?.hex;
}

/** Adds a colour to the palette, or takes it out if it is already in; a full palette lets its oldest colour go. */
export function toggleColour(palette: string[], name: string): string[] {
  if (palette.includes(name)) return palette.filter((colour) => colour !== name);
  const next = [...palette, name];
  return next.length > MAX_PALETTE ? next.slice(next.length - MAX_PALETTE) : next;
}
