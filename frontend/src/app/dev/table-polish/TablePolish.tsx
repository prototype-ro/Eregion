"use client";

/*
 * Table interface polish: three ways to make the two-band interface belong to the painted world, and three ways to
 * show what a card in play carries (power and toughness, counters, damage, attachments, its state in combat).
 * A throw-away comparison; nothing here is wired to a game.
 */

import { useEffect, useState, type CSSProperties, type ReactNode } from "react";
import { CARDS } from "../table-lab/mock";

/** What each world lends the interface: its light as the accent, its deepest shadow as the band colour. */
const WORLDS = {
  drevan: { name: "Drevan Table", accent: "#f2b25c", hot: "#ff7a4a", deep: "18,11,8", floor: "/dev-lab/table/kaalia-map.jpg" },
  wasteland: { name: "Wasteland", accent: "#86e0d4", hot: "#ff6a4a", deep: "5,10,13", floor: "/dev-lab/table/plate-map.jpg" },
} as const;
type WorldKey = keyof typeof WORLDS;
type World = (typeof WORLDS)[WorldKey];

const STEPS = ["Untap", "Upkeep", "Draw", "Main", "Combat", "Attack", "Block", "Damage", "Main 2", "End"];
const NOW = 5;
const OTHERS = [
  { name: "Mirel", life: 9, hand: 4, attacked: true },
  { name: "Thane", life: 26, hand: 5 },
  { name: "Orla", life: 31, hand: 6 },
];
const INK = "#efe9dd";
const caps: CSSProperties = { letterSpacing: "0.16em", textTransform: "uppercase" };
const num: CSSProperties = { fontVariantNumeric: "tabular-nums", fontWeight: 200, lineHeight: 1 };

type Band = "smoke" | "forged" | "letterbox";
const BANDS: Array<{ key: Band; name: string; idea: string }> = [
  { key: "smoke", name: "B1. Smoke", idea: "No edge at all: the painting darkens into the band like smoke at the frame's edge. The band takes the world's own shadow colour, and its accent is the world's light. When the game waits for you, a line of that light runs along the lower band." },
  { key: "forged", name: "B2. Forged rail", idea: "A solid rail in the world's shadow colour with a fine double rule in the world's metal, the same family as the zone frames. Steps are marked with a small ember. Reads as an object belonging to the place." },
  { key: "letterbox", name: "B3. Letterbox", idea: "Pure black cinema bars. The painting is never tinted or touched; the interface is the film's frame. Plainest of the three, and the same in every world." },
];

function Steps({ world, ember }: { world: World; ember?: boolean }) {
  return (
    <div style={{ display: "flex", gap: "1.7cqh", alignItems: "center", ...caps, fontSize: "1.2cqh" }}>
      {STEPS.map((step, i) => (
        <span key={step} style={{ display: "inline-flex", alignItems: "center", gap: "0.6cqh", color: i === NOW ? world.accent : INK, opacity: i === NOW ? 1 : i < NOW ? 0.3 : 0.55 }}>
          {ember && i === NOW && <span style={{ width: "0.7cqh", height: "0.7cqh", background: world.hot, transform: "rotate(45deg)", boxShadow: `0 0 1cqh ${world.hot}` }} />}
          {step}
        </span>
      ))}
    </div>
  );
}

function Others({ world }: { world: World }) {
  return (
    <div style={{ marginLeft: "auto", display: "flex", gap: "3.6cqh", alignItems: "baseline" }}>
      {OTHERS.map((p) => (
        <span key={p.name} style={{ display: "inline-flex", alignItems: "baseline", gap: "1cqh", opacity: p.attacked ? 1 : 0.75 }}>
          <span style={{ ...caps, fontSize: "1.2cqh" }}>{p.name}</span>
          <span style={{ ...num, fontSize: "2.4cqh", color: p.attacked ? world.hot : INK }}>{p.life}</span>
          <span style={{ ...caps, fontSize: "1cqh", opacity: 0.5 }}>{p.hand} in hand</span>
        </span>
      ))}
    </div>
  );
}

function Ask({ world }: { world: World }) {
  return (
    <div style={{ display: "flex", gap: "3.4cqh", alignItems: "center" }}>
      <div>
        <div style={{ fontSize: "1.7cqh" }}>Declare attackers</div>
        <div style={{ fontSize: "1.15cqh", opacity: 0.6, marginTop: "0.2cqh" }}>2 chosen, attacking Mirel</div>
      </div>
      <span style={{ ...caps, fontSize: "1.2cqh", opacity: 0.6 }}>Attack all</span>
      <span style={{ ...caps, fontSize: "1.2cqh", opacity: 0.6 }}>No attack</span>
      <span style={{ ...caps, fontSize: "1.4cqh", color: world.accent, borderBottom: `1px solid ${world.accent}`, paddingBottom: "0.5cqh" }}>Attack with 2</span>
    </div>
  );
}

function You() {
  return (
    <div style={{ display: "flex", alignItems: "baseline", gap: "1.6cqh" }}>
      <span style={{ ...num, fontSize: "4.6cqh" }}>34</span>
      <span style={{ ...caps, fontSize: "1.1cqh", opacity: 0.55 }}>Aldis · library 62 · graveyard 3</span>
    </div>
  );
}

function Bands({ kind, world, worldKey }: { kind: Band; world: World; worldKey: WorldKey }) {
  const row: CSSProperties = { position: "absolute", left: 0, right: 0, display: "flex", alignItems: "center", padding: "0 3cqh", gap: "4cqh" };
  const turn = <span style={{ ...caps, fontSize: "1.3cqh" }}><span style={{ opacity: 0.55 }}>Turn 7 · </span>Aldis</span>;
  let top: CSSProperties;
  let bottom: CSSProperties;
  let extra: ReactNode = null;
  if (kind === "smoke") {
    top = { ...row, top: 0, height: "11cqh", alignItems: "flex-start", paddingTop: "2.2cqh", background: `linear-gradient(to bottom, rgba(${world.deep},0.96) 0%, rgba(${world.deep},0.82) 45%, rgba(${world.deep},0) 100%)` };
    bottom = { ...row, bottom: 0, height: "13cqh", alignItems: "flex-end", paddingBottom: "2.2cqh", justifyContent: "space-between", background: `linear-gradient(to top, rgba(${world.deep},0.98) 0%, rgba(${world.deep},0.86) 50%, rgba(${world.deep},0) 100%)` };
    extra = <div style={{ position: "absolute", left: "30%", right: 0, bottom: 0, height: "1px", background: `linear-gradient(to right, transparent, ${world.accent})`, boxShadow: `0 0 1.6cqh ${world.accent}` }} />;
  } else if (kind === "forged") {
    const rule = `color-mix(in srgb, ${world.accent} 42%, transparent)`;
    top = { ...row, top: 0, height: "6.2cqh", background: `rgb(${world.deep})`, borderBottom: `1px solid ${rule}`, boxShadow: `0 0.35cqh 0 rgb(${world.deep}), 0 calc(0.35cqh + 1px) 0 color-mix(in srgb, ${world.accent} 18%, transparent), 0 1.2cqh 3cqh rgba(0,0,0,0.6)` };
    bottom = { ...row, bottom: 0, height: "7.6cqh", justifyContent: "space-between", background: `rgb(${world.deep})`, borderTop: `1px solid ${rule}`, boxShadow: `0 -0.35cqh 0 rgb(${world.deep}), 0 calc(-0.35cqh - 1px) 0 color-mix(in srgb, ${world.accent} 18%, transparent), 0 -1.2cqh 3cqh rgba(0,0,0,0.6)` };
  } else {
    top = { ...row, top: 0, height: "6.2cqh", background: "#000" };
    bottom = { ...row, bottom: 0, height: "7.6cqh", justifyContent: "space-between", background: "#000" };
  }
  return (
    <div style={{ position: "relative", width: "100%", aspectRatio: "16 / 9", containerType: "size", overflow: "clip", color: INK, background: "#000" }}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={`/dev-lab/table/chrome/bg-${worldKey}.jpg`} alt="" style={{ position: "absolute", inset: 0, width: "100%", height: "100%" }} />
      <div style={top}>{turn}<Steps world={world} ember={kind === "forged"} /><Others world={world} /></div>
      <div style={bottom}><You /><Ask world={world} /></div>
      {extra}
    </div>
  );
}

/** What a card in play can carry. One strip shows every case side by side. */
interface Case { card: string; label: string; pt?: [number, number]; base?: [number, number]; damage?: number; counters?: Array<[string, number]>; tapped?: boolean; sick?: boolean; attacking?: boolean; target?: boolean; aura?: string; loyalty?: number }
const CASES: Case[] = [
  { card: "Serra Angel", label: "Plain", pt: [4, 4], base: [4, 4] },
  { card: "Llanowar Elves", label: "Raised by counters", pt: [3, 3], base: [1, 1], counters: [["+1/+1", 2]] },
  { card: "Shivan Dragon", label: "Damaged", pt: [5, 5], base: [5, 5], damage: 3 },
  { card: "Wind Drake", label: "Just arrived", pt: [2, 2], base: [2, 2], sick: true },
  { card: "Baneslayer Angel", label: "Attacking", pt: [5, 5], base: [5, 5], attacking: true },
  { card: "Solemn Simulacrum", label: "Equipped, targeted", pt: [2, 2], base: [2, 2], aura: "Lightning Greaves", target: true },
  { card: "Rhystic Study", label: "Other counters", counters: [["charge", 3], ["age", 1]] },
  { card: "Sol Ring", label: "Tapped", tapped: true },
];
type Mark = "tab" | "plate" | "ground" | "reprint" | "numerals" | "spine" | "fade" | "final";
const MARKS: Array<{ key: Mark; name: string; idea: string }> = [
  { key: "tab", name: "K1. Hanging tab", idea: "A small square tab in the world's shadow colour hangs from the card's lower edge: power and toughness right, counters left. Nothing covers the art. Changed numbers take the world's light, damage its heat." },
  { key: "plate", name: "K2. On the card", idea: "The number sits where the card already prints it, lower right, enlarged on a dark plate. Counters are ticks along the left edge. No element outside the card, so rows can pack tight." },
  { key: "final", name: "K1 final. Hanging tab, refined", idea: "The tab from K1 without its box outline: a square of the world's shadow hanging from the card, quiet while the numbers are as printed, lit by a line of the world's light or heat once they change (from K4). Counters hang on the left as a diamond, a count and a name. A tapped card keeps its tab upright." },
  { key: "reprint", name: "K4. Reprint", idea: "No added element. The card already prints its numbers, so an untouched creature shows nothing extra. When a number changes, the card's own box is reprinted in place, same size and lettering, in the world's light or heat. Counters are small diamonds along the lower edge, one per counter." },
  { key: "numerals", name: "K5. Numerals", idea: "No box at all. Large thin numerals stand half behind the card's lower edge, power left and toughness right, like figures set in a book. Counters are tally strokes beside them." },
  { key: "spine", name: "K6. Spine", idea: "A thin strip runs down the card's right edge like the spine of a book: power at the top, toughness at the bottom, counters as notches between. The card face is never touched and rows can still pack." },
  { key: "fade", name: "K7. Fade", idea: "The card's own lower edge darkens into the world's shadow and the numbers sit in that shade, full width: counters left, power and toughness right. No border, no box; reads as light falling off the card." },
  { key: "ground", name: "K3. On the ground", idea: "Numbers are light on the floor in front of the card, as if the place itself keeps score. Most part of the world; hardest to read on a busy floor or in an overlapped row." },
];

function Piece({ one, mark, world }: { one: Case; mark: Mark; world: World }) {
  const card = CARDS.find((c) => c.name === one.card) ?? CARDS[0];
  const raised = one.pt && one.base && (one.pt[0] > one.base[0] || one.pt[1] > one.base[1]);
  const hurt = (one.damage ?? 0) > 0;
  const toughness = one.pt ? one.pt[1] - (one.damage ?? 0) : 0;
  const ptColour = hurt ? world.hot : raised ? world.accent : INK;
  const w = 13.5;
  const pt = one.pt ? (
    <span style={{ ...num, fontWeight: 400, color: ptColour }}>
      {one.pt[0]}<span style={{ opacity: 0.5, margin: "0 0.15em" }}>/</span>{hurt ? toughness : one.pt[1]}
    </span>
  ) : null;
  const counters = one.counters ?? [];
  const total = counters.reduce((sum, [, n]) => sum + n, 0);
  const changed = raised || hurt;
  const dark = `rgb(${world.deep})`;
  const rule = `1px solid color-mix(in srgb, ${world.accent} 40%, transparent)`;
  return (
    <div style={{ display: "grid", justifyItems: "center", gap: "5cqh" }}>
      <div style={{ position: "relative", width: `${w}cqh`, aspectRatio: "5 / 7", transform: `${one.tapped ? "rotate(90deg)" : ""} ${one.attacking ? "translateY(-2.4cqh)" : ""}`, filter: one.sick ? "saturate(0.45) brightness(0.78)" : undefined }}>
        {one.aura && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={(CARDS.find((c) => c.name === one.aura) ?? CARDS[0]).full} alt="" style={{ position: "absolute", left: "8%", top: "-13%", width: "100%", borderRadius: "0.6cqh", boxShadow: "0 0.6cqh 1.4cqh rgba(0,0,0,0.7)" }} />
        )}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={card.full} alt={card.name} style={{ position: "relative", width: "100%", borderRadius: "0.6cqh", display: "block", boxShadow: `${one.attacking ? "0 2.4cqh 2.6cqh" : "0 0.7cqh 1.4cqh"} rgba(0,0,0,0.75)${one.target ? `, 0 0 0 1px ${world.accent}, 0 0 2.4cqh ${world.accent}` : ""}${one.attacking ? `, 0 0 0 1px ${world.hot}` : ""}` }} />
        {mark === "tab" && (pt || counters.length > 0) && (
          <div style={{ position: "absolute", left: 0, right: 0, top: "100%", display: "flex", justifyContent: "space-between", transform: one.tapped ? "rotate(-90deg)" : undefined }}>
            <span style={{ display: "flex" }}>
              {counters.map(([name, n]) => (
                <span key={name} style={{ background: dark, borderBottom: rule, borderLeft: rule, borderRight: rule, padding: "0.35cqh 0.8cqh", fontSize: "1.15cqh", ...caps, letterSpacing: "0.08em", color: name === "+1/+1" ? world.accent : INK }}>{name} <span style={num}>×{n}</span></span>
              ))}
            </span>
            {pt && <span style={{ background: dark, borderBottom: rule, borderLeft: rule, borderRight: rule, padding: "0.3cqh 1cqh", fontSize: "2cqh" }}>{pt}</span>}
          </div>
        )}
        {mark === "plate" && pt && <span style={{ position: "absolute", right: "-4%", bottom: "-3%", background: dark, border: rule, padding: "0.3cqh 1cqh", fontSize: "2.2cqh", boxShadow: "0 0.4cqh 1cqh rgba(0,0,0,0.6)" }}>{pt}</span>}
        {mark === "plate" && counters.length > 0 && (
          <div style={{ position: "absolute", left: "-5%", top: "14%", display: "grid", gap: "0.5cqh" }}>
            {counters.map(([name, n]) => (
              <span key={name} style={{ background: dark, border: rule, padding: "0.25cqh 0.6cqh", fontSize: "1.1cqh", ...caps, letterSpacing: "0.06em", color: name === "+1/+1" ? world.accent : INK }}><span style={num}>{n}</span> {name}</span>
            ))}
          </div>
        )}
        {mark === "final" && (pt || total > 0) && (
          <div style={{ position: "absolute", left: 0, right: 0, top: "calc(100% - 0.5cqh)", display: "flex", justifyContent: "space-between", alignItems: "flex-start", transform: one.tapped ? "rotate(-90deg)" : undefined }}>
            <span style={{ display: "flex", gap: "1px" }}>
              {counters.map(([name, n]) => (
                <span key={name} style={{ display: "inline-flex", alignItems: "center", gap: "0.5cqh", background: dark, padding: "0.75cqh 0.8cqh 0.4cqh", fontSize: "1.05cqh", ...caps, letterSpacing: "0.06em", boxShadow: "0 0.4cqh 0.9cqh rgba(0,0,0,0.6)" }}>
                  <span style={{ width: "0.7cqh", height: "0.7cqh", transform: "rotate(45deg)", background: name === "+1/+1" ? world.accent : INK }} />
                  <span style={{ ...num, fontWeight: 400, fontSize: "1.4cqh" }}>{n}</span>
                  <span style={{ opacity: 0.7 }}>{name}</span>
                </span>
              ))}
            </span>
            {pt && (
              <span style={{ background: dark, padding: "0.75cqh 1cqh 0.3cqh", fontSize: "2cqh", opacity: changed ? 1 : 0.86, boxShadow: `0 0.4cqh 0.9cqh rgba(0,0,0,0.6)${changed ? `, inset 0 -2px 0 ${ptColour}, 0 0.5cqh 1.4cqh -0.3cqh ${ptColour}` : ""}` }}>{pt}</span>
            )}
          </div>
        )}
        {mark === "reprint" && pt && changed && (
          <span style={{ position: "absolute", right: "5.2%", bottom: "4.3%", width: "19%", height: "6.4%", display: "grid", placeItems: "center", background: hurt ? "#2a0d08" : "#14110c", color: ptColour, fontFamily: "Georgia, 'Times New Roman', serif", fontWeight: 700, fontSize: "1.05cqh", borderRadius: "0.35cqh", boxShadow: `0 0 0 1px ${ptColour}, 0 0 1.2cqh ${ptColour}` }}>{pt}</span>
        )}
        {mark === "reprint" && total > 0 && (
          <div style={{ position: "absolute", left: "8%", bottom: "-0.55cqh", display: "flex", gap: "0.55cqh" }}>
            {counters.flatMap(([name, n]) => Array.from({ length: n }, (_, i) => (
              <span key={name + i} title={name} style={{ width: "1cqh", height: "1cqh", transform: "rotate(45deg)", background: name === "+1/+1" ? world.accent : INK, boxShadow: "0 0 0 1px #000, 0 0.2cqh 0.5cqh #000" }} />
            )))}
          </div>
        )}
        {mark === "numerals" && pt && one.pt && (
          <>
            <span style={{ ...num, position: "absolute", left: "-10%", bottom: "-2.2cqh", fontSize: "4.6cqh", color: raised ? world.accent : INK, textShadow: "0 0 0.6cqh #000, 0 0 0.2cqh #000" }}>{one.pt[0]}</span>
            <span style={{ ...num, position: "absolute", right: "-10%", bottom: "-2.2cqh", fontSize: "4.6cqh", color: ptColour, textShadow: "0 0 0.6cqh #000, 0 0 0.2cqh #000" }}>{hurt ? toughness : one.pt[1]}</span>
          </>
        )}
        {mark === "numerals" && total > 0 && (
          <div style={{ position: "absolute", left: 0, right: 0, top: "101%", display: "flex", justifyContent: "center", gap: "1.2cqh", transform: one.tapped ? "rotate(-90deg)" : undefined }}>
            {counters.map(([name, n]) => (
              <span key={name} style={{ display: "inline-flex", alignItems: "center", gap: "0.3cqh" }}>
                {Array.from({ length: n }, (_, i) => <span key={i} style={{ width: "1px", height: "1.5cqh", background: name === "+1/+1" ? world.accent : INK, transform: "rotate(12deg)", boxShadow: "0 0 0.3cqh #000" }} />)}
                <span style={{ ...caps, fontSize: "0.9cqh", marginLeft: "0.3cqh", opacity: 0.8, textShadow: "0 0 0.5cqh #000" }}>{name}</span>
              </span>
            ))}
          </div>
        )}
        {mark === "spine" && (pt || total > 0) && (
          <div style={{ position: "absolute", left: "100%", top: "3%", bottom: "3%", width: "2.3cqh", background: dark, borderRight: rule, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "space-between", padding: "0.5cqh 0" }}>
            <span style={{ ...num, fontWeight: 400, fontSize: "1.8cqh", color: raised ? world.accent : INK }}>{one.pt ? one.pt[0] : ""}</span>
            <span style={{ display: "grid", gap: "0.45cqh" }}>
              {counters.flatMap(([name, n]) => Array.from({ length: n }, (_, i) => <span key={name + i} style={{ width: "1.1cqh", height: "2px", background: name === "+1/+1" ? world.accent : INK }} />))}
            </span>
            <span style={{ ...num, fontWeight: 400, fontSize: "1.8cqh", color: ptColour }}>{one.pt ? (hurt ? toughness : one.pt[1]) : ""}</span>
          </div>
        )}
        {mark === "fade" && (pt || total > 0) && (
          <div style={{ position: "absolute", left: 0, right: 0, bottom: 0, height: "30%", borderRadius: "0 0 0.6cqh 0.6cqh", background: `linear-gradient(to top, rgba(${world.deep},0.97) 0%, rgba(${world.deep},0.9) 45%, rgba(${world.deep},0) 100%)`, display: "flex", alignItems: "flex-end", justifyContent: "space-between", padding: "0 0.9cqh 0.6cqh" }}>
            <span style={{ display: "grid", gap: "0.1cqh", ...caps, letterSpacing: "0.06em", fontSize: "1cqh" }}>
              {counters.map(([name, n]) => <span key={name} style={{ color: name === "+1/+1" ? world.accent : INK }}><span style={num}>{n}</span> {name}</span>)}
            </span>
            {pt && <span style={{ fontSize: "2.5cqh" }}>{pt}</span>}
          </div>
        )}
        {mark === "ground" && (pt || counters.length > 0) && (
          <div style={{ position: "absolute", left: 0, right: 0, top: "104%", display: "flex", justifyContent: "center", gap: "1.4cqh", alignItems: "baseline", textShadow: `0 0 0.5cqh #000, 0 0 1.6cqh ${ptColour}`, transform: one.tapped ? "rotate(-90deg)" : undefined }}>
            {counters.map(([name, n]) => <span key={name} style={{ fontSize: "1.15cqh", ...caps, letterSpacing: "0.08em", opacity: 0.9 }}>{name} ×{n}</span>)}
            {pt && <span style={{ fontSize: "2.4cqh" }}>{pt}</span>}
          </div>
        )}
      </div>
      <div style={{ ...caps, fontSize: "1.1cqh", opacity: 0.6, textShadow: "0 0 0.8cqh #000" }}>{one.label}</div>
    </div>
  );
}

function Marks({ mark, world }: { mark: Mark; world: World }) {
  return (
    <div style={{ position: "relative", width: "100%", aspectRatio: "16 / 5.6", containerType: "size", overflow: "clip", color: INK, background: `rgb(${world.deep})` }}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={world.floor} alt="" style={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "cover", objectPosition: "50% 58%" }} />
      <div style={{ position: "absolute", left: "50%", top: "50%", width: "50%", height: "50%", transform: "translate(-50%, -50%) scale(2)", display: "flex", alignItems: "center", justifyContent: "space-between" }}>
        {CASES.map((one) => <Piece key={one.label} one={one} mark={mark} world={world} />)}
      </div>
    </div>
  );
}

export function TablePolish() {
  const [worldKey, setWorldKey] = useState<WorldKey>("drevan");
  const world = WORLDS[worldKey];
  const flip = () => setWorldKey((now) => (now === "drevan" ? "wasteland" : "drevan"));
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "w") flip();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  return (
    <main style={{ background: "#08090b", color: INK, minHeight: "100vh", padding: "32px 24px 80px" }}>
      <div style={{ maxWidth: 1500, margin: "0 auto", display: "grid", gap: 56 }}>
        <header>
          <h1 style={{ fontSize: 22, fontWeight: 500 }}>Two bands, polished three ways. Card marks, three ways.</h1>
          <button type="button" onClick={flip} style={{ marginTop: 12, textDecoration: "underline", minHeight: 44 }}>World: {world.name} (W)</button>
        </header>
        {BANDS.map((one) => (
          <section key={one.key} data-shot={one.key}>
            <h2 style={{ fontSize: 17, fontWeight: 500 }}>{one.name}</h2>
            <p style={{ opacity: 0.65, margin: "4px 0 14px", maxWidth: 820 }}>{one.idea}</p>
            <Bands kind={one.key} world={world} worldKey={worldKey} />
          </section>
        ))}
        {MARKS.map((one) => (
          <section key={one.key} data-shot={one.key}>
            <h2 style={{ fontSize: 17, fontWeight: 500 }}>{one.name}</h2>
            <p style={{ opacity: 0.65, margin: "4px 0 14px", maxWidth: 820 }}>{one.idea}</p>
            <Marks mark={one.key} world={world} />
          </section>
        ))}
      </div>
    </main>
  );
}
