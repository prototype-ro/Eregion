/*
 * Sample sleeves and playmats for the mock table and the mock lobby: small pictures drawn here as SVG and handed out
 * as data: addresses, so nothing is downloaded and the mock engine stays free of the DOM. They stand in for what
 * players upload, so they are deliberately varied and busy: the table has to stay readable on top of them.
 */

const svg = (width: number, height: number, body: string) =>
  `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${body}</svg>`)}`;

interface Tone {
  deep: string;
  mid: string;
  bright: string;
  spark: string;
}

const TONES: Tone[] = [
  { deep: "#1b0b12", mid: "#7a1f3d", bright: "#e0577a", spark: "#ffd9a8" },
  { deep: "#07171c", mid: "#0f5f6e", bright: "#4fd0c4", spark: "#f4f1c9" },
  { deep: "#16110a", mid: "#8a5a14", bright: "#f0b545", spark: "#fff3cf" },
  { deep: "#0d0b1f", mid: "#3b2f8f", bright: "#9b8cff", spark: "#ffe1f4" },
  { deep: "#0a160c", mid: "#27662f", bright: "#84d36a", spark: "#f3ffd2" },
  { deep: "#1c0d07", mid: "#9a3412", bright: "#ff8a4c", spark: "#ffe9c2" },
  { deep: "#101316", mid: "#44525e", bright: "#c3d0da", spark: "#ffffff" },
  { deep: "#170a1c", mid: "#6d1f86", bright: "#d47be8", spark: "#c9fff4" },
];

export const SAMPLE_LOOK_COUNT = TONES.length;

const tone = (n: number) => TONES[((n % TONES.length) + TONES.length) % TONES.length];

/** A card back, 5:7. Eight designs, by number. */
export function sampleSleeve(n: number): string {
  const t = tone(n);
  const motif = ((n % 4) + 4) % 4;
  let art = "";
  if (motif === 0) {
    art = [110, 84, 58, 32].map((r, i) => `<circle cx="125" cy="175" r="${r}" fill="none" stroke="${i % 2 ? t.spark : t.bright}" stroke-width="${i % 2 ? 2 : 7}"/>`).join("");
  } else if (motif === 1) {
    for (let i = -6; i < 10; i += 1) art += `<path d="M${i * 44 - 80} 350 L${i * 44 + 170} 0" stroke="${i % 3 === 0 ? t.spark : t.bright}" stroke-width="${i % 3 === 0 ? 3 : 14}" opacity="${i % 3 === 0 ? 0.9 : 0.55}"/>`;
  } else if (motif === 2) {
    for (let y = 0; y < 6; y += 1) for (let x = 0; x < 4; x += 1) art += `<path d="M${35 + x * 60} ${25 + y * 60} l26 30 l-26 30 l-26 -30z" fill="${(x + y) % 2 ? t.bright : "none"}" stroke="${t.spark}" stroke-width="2" opacity="0.85"/>`;
  } else {
    const points: string[] = [];
    for (let i = 0; i < 16; i += 1) {
      const angle = (i * Math.PI) / 8;
      const r = i % 2 ? 46 : 118;
      points.push(`${(125 + Math.sin(angle) * r).toFixed(1)},${(175 - Math.cos(angle) * r).toFixed(1)}`);
    }
    art = `<polygon points="${points.join(" ")}" fill="${t.bright}" opacity="0.8"/><circle cx="125" cy="175" r="30" fill="${t.deep}" stroke="${t.spark}" stroke-width="3"/>`;
  }
  return svg(
    250,
    350,
    `<defs><radialGradient id="g" cx="50%" cy="50%" r="75%"><stop offset="0" stop-color="${t.mid}"/><stop offset="1" stop-color="${t.deep}"/></radialGradient><clipPath id="c"><rect x="16" y="16" width="218" height="318" rx="10"/></clipPath></defs>` +
      `<rect width="250" height="350" fill="${t.deep}"/><rect x="16" y="16" width="218" height="318" rx="10" fill="url(#g)"/><g clip-path="url(#c)">${art}</g>` +
      `<rect x="16" y="16" width="218" height="318" rx="10" fill="none" stroke="${t.spark}" stroke-width="2.5"/>`,
  );
}

/** A whole-card picture that is not quite card-shaped (3:4), standing in for a player's own proxy. */
export function sampleProxy(n: number): string {
  const t = tone(n);
  return svg(
    600,
    800,
    `<defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${t.bright}"/><stop offset="1" stop-color="${t.deep}"/></linearGradient></defs><rect width="600" height="800" fill="url(#g)"/>` +
      `<circle cx="300" cy="250" r="130" fill="${t.spark}"/><path d="M0 560 L150 380 L300 520 L450 340 L600 540 V800 H0z" fill="${t.mid}"/><path d="M0 700 L200 560 L380 690 L600 600 V800 H0z" fill="${t.deep}"/>` +
      `<rect x="14" y="14" width="572" height="772" rx="26" fill="none" stroke="${t.spark}" stroke-width="10"/>`,
  );
}

/**
 * A playmat, 12:7 landscape. Eight designs, by number. Calm by default: a table reads best on a dark, quiet mat, so the
 * samples are drawn low and dark. `calm: false` gives the same picture at full strength, for use as a picture of its own.
 */
export function samplePlaymat(n: number, calm = true): string {
  const t = tone(n + 3);
  const motif = ((n % 4) + 4) % 4;
  let art = "";
  if (motif === 0) {
    // A low sun over ridges.
    art =
      `<circle cx="860" cy="300" r="170" fill="${t.spark}" opacity="0.9"/><circle cx="860" cy="300" r="250" fill="none" stroke="${t.bright}" stroke-width="6" opacity="0.6"/>` +
      `<path d="M0 520 L180 330 L330 470 L520 250 L700 480 L880 360 L1040 500 L1200 380 V700 H0z" fill="${t.mid}"/>` +
      `<path d="M0 620 L220 470 L420 600 L640 430 L860 610 L1040 520 L1200 600 V700 H0z" fill="${t.deep}"/>`;
  } else if (motif === 1) {
    // Bands of waves.
    for (let i = 0; i < 7; i += 1) {
      const y = 90 + i * 95;
      art += `<path d="M0 ${y} C200 ${y - 70} 400 ${y + 70} 600 ${y} S1000 ${y - 70} 1200 ${y} V700 H0z" fill="${i % 2 ? t.mid : t.bright}" opacity="${0.35 + i * 0.08}"/>`;
    }
    art += `<circle cx="250" cy="150" r="70" fill="${t.spark}" opacity="0.85"/>`;
  } else if (motif === 2) {
    // A lattice of tiles around a sigil.
    for (let y = 0; y < 7; y += 1) for (let x = 0; x < 12; x += 1) if ((x + y) % 2 === 0) art += `<rect x="${x * 100 + 8}" y="${y * 100 + 8}" width="84" height="84" rx="12" fill="${(x * 7 + y * 3) % 5 === 0 ? t.bright : t.mid}" opacity="0.7"/>`;
    art += `<circle cx="600" cy="350" r="190" fill="${t.deep}" stroke="${t.spark}" stroke-width="8"/><path d="M600 190 L740 430 H460z" fill="none" stroke="${t.bright}" stroke-width="10"/><circle cx="600" cy="360" r="46" fill="${t.spark}"/>`;
  } else {
    // Rays from a corner.
    for (let i = 0; i < 14; i += 1) {
      const a = (i / 14) * (Math.PI / 2);
      const b = ((i + 0.5) / 14) * (Math.PI / 2);
      art += `<path d="M0 700 L${(Math.cos(a) * 1500).toFixed(0)} ${(700 - Math.sin(a) * 1500).toFixed(0)} L${(Math.cos(b) * 1500).toFixed(0)} ${(700 - Math.sin(b) * 1500).toFixed(0)}z" fill="${i % 2 ? t.bright : t.mid}" opacity="0.75"/>`;
    }
    art += `<circle cx="0" cy="700" r="230" fill="${t.spark}"/><circle cx="0" cy="700" r="330" fill="none" stroke="${t.spark}" stroke-width="5" opacity="0.7"/>`;
  }
  return svg(1200, 700, `<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${t.mid}"/><stop offset="1" stop-color="${t.deep}"/></linearGradient></defs><rect width="1200" height="700" fill="url(#g)"/>${calm ? `<g opacity="0.42">${art}</g><rect width="1200" height="700" fill="#07090a" opacity="0.5"/>` : art}`);
}
