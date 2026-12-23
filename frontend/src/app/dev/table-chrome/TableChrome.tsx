"use client";

/*
 * Table interface variants: the same moment of a game (declaring attackers, four players) with four different
 * treatments of everything that is not the battlefield: turn and step, players, the question being asked, the log.
 * A throw-away comparison so one can be chosen before the real interface is rebuilt. Nothing here is wired to a game.
 */

import { useEffect, useState, type CSSProperties, type ReactNode } from "react";

const STEPS = ["Untap", "Upkeep", "Draw", "Main", "Combat", "Attack", "Block", "Damage", "Main 2", "End"];
const NOW = 5;
const PLAYERS = [
  { name: "Aldis", life: 34, hand: 7, library: 62, you: true },
  { name: "Mirel", life: 9, hand: 4, library: 43, target: true },
  { name: "Thane", life: 26, hand: 5, library: 39 },
  { name: "Orla", life: 31, hand: 6, library: 41 },
];
const LOG = ["Aldis draws a card.", "Aldis casts Serra Angel.", "Mirel passes.", "Declare attackers."];
const INK = "#ece8df";
const caps: CSSProperties = { letterSpacing: "0.16em", textTransform: "uppercase" };
const shade = "0 0 1.2cqh #000, 0 0 0.4cqh #000";

type Key = "bare" | "bands" | "ledger" | "margin";
const VARIANTS: Array<{ key: Key; name: string; idea: string }> = [
  { key: "bare", name: "A. Bare type", idea: "No panels at all. Text sits straight on the painting, held by a soft shadow. The world stays whole." },
  { key: "bands", name: "B. Two bands", idea: "A thin dark band along the top and one along the bottom, square, hairline edge. Everything lives in them." },
  { key: "ledger", name: "C. Ledger", idea: "Solid square blocks docked in the corners, ruled like a score sheet. Numbers first, no decoration." },
  { key: "margin", name: "D. Side margin", idea: "One narrow dark column down the left holds players, steps and log. The battlefield is never covered." },
];

function Steps({ gap = "1.8cqh", dot = false }: { gap?: string; dot?: boolean }) {
  return (
    <div style={{ display: "flex", gap, alignItems: "baseline", ...caps, fontSize: "1.25cqh" }}>
      {STEPS.map((step, i) => (
        <span key={step} style={{ opacity: i === NOW ? 1 : 0.42, borderBottom: i === NOW ? `1px solid ${INK}` : "1px solid transparent", paddingBottom: "0.4cqh" }}>
          {dot && i !== NOW ? step.slice(0, 1) : step}
        </span>
      ))}
    </div>
  );
}

function Ask({ row = false }: { row?: boolean }) {
  const action: CSSProperties = { ...caps, fontSize: "1.5cqh", paddingBottom: "0.5cqh", borderBottom: `1px solid ${INK}` };
  return (
    <div style={{ display: "flex", flexDirection: row ? "row" : "column", gap: row ? "4cqh" : "1.2cqh", alignItems: row ? "center" : "flex-end" }}>
      <div style={{ textAlign: row ? "left" : "right" }}>
        <div style={{ fontSize: "1.9cqh" }}>Declare attackers</div>
        <div style={{ fontSize: "1.3cqh", opacity: 0.6, marginTop: "0.3cqh" }}>2 chosen, attacking Mirel</div>
      </div>
      <div style={{ display: "flex", gap: "3cqh", alignItems: "baseline" }}>
        <span style={{ ...caps, fontSize: "1.3cqh", opacity: 0.6 }}>Attack all</span>
        <span style={{ ...caps, fontSize: "1.3cqh", opacity: 0.6 }}>No attack</span>
        <span style={action}>Attack with 2</span>
      </div>
    </div>
  );
}

function Player({ p, wide = false }: { p: (typeof PLAYERS)[number]; wide?: boolean }) {
  return (
    <div style={{ display: "grid", gridTemplateColumns: wide ? "1fr auto" : "auto auto", columnGap: "1.6cqh", alignItems: "baseline", opacity: p.you || p.target ? 1 : 0.72 }}>
      <div>
        <div style={{ ...caps, fontSize: "1.3cqh" }}>
          {p.name}
          {p.you && <span style={{ opacity: 0.5 }}> · you</span>}
          {p.target && <span style={{ color: "#ff8a6a" }}> · attacked</span>}
        </div>
        <div style={{ fontSize: "1.15cqh", opacity: 0.55, marginTop: "0.2cqh", ...caps }}>
          hand {p.hand} · library {p.library}
        </div>
      </div>
      <div style={{ fontSize: p.you ? "4.4cqh" : "3cqh", fontWeight: 200, lineHeight: 1, fontVariantNumeric: "tabular-nums", textAlign: "right" }}>{p.life}</div>
    </div>
  );
}

function Log({ lines = 4 }: { lines?: number }) {
  return (
    <div style={{ fontSize: "1.25cqh", lineHeight: 1.7 }}>
      {LOG.slice(-lines).map((line, i, all) => (
        <div key={line} style={{ opacity: i === all.length - 1 ? 0.95 : 0.5 }}>{line}</div>
      ))}
    </div>
  );
}

function Frame({ world, children }: { world: string; children: ReactNode }) {
  return (
    <div style={{ position: "relative", width: "100%", aspectRatio: "16 / 9", containerType: "size", overflow: "clip", color: INK, background: "#000" }}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={`/dev-lab/table/chrome/bg-${world}.jpg`} alt="" style={{ position: "absolute", inset: 0, width: "100%", height: "100%" }} />
      {children}
    </div>
  );
}

function Variant({ kind, world }: { kind: Key; world: string }) {
  const turn = (
    <span style={{ ...caps, fontSize: "1.4cqh" }}>
      <span style={{ opacity: 0.55 }}>Turn 7 · </span>Aldis
    </span>
  );
  if (kind === "bare") {
    return (
      <Frame world={world}>
        <div style={{ position: "absolute", inset: 0, textShadow: shade }}>
          <div style={{ position: "absolute", left: 0, right: 0, top: "2.6cqh", display: "grid", justifyItems: "center", gap: "1cqh" }}>{turn}<Steps /></div>
          <div style={{ position: "absolute", left: "3cqh", top: "9cqh", display: "grid", gap: "2.2cqh" }}>{PLAYERS.slice(1).map((p) => <Player key={p.name} p={p} />)}</div>
          <div style={{ position: "absolute", left: "3cqh", bottom: "3cqh" }}><Player p={PLAYERS[0]} /></div>
          <div style={{ position: "absolute", right: "3cqh", bottom: "3cqh" }}><Ask /></div>
          <div style={{ position: "absolute", right: "3cqh", top: "9cqh", textAlign: "right" }}><Log lines={3} /></div>
        </div>
      </Frame>
    );
  }
  if (kind === "bands") {
    const band: CSSProperties = { position: "absolute", left: 0, right: 0, background: "rgba(6,7,9,0.9)", display: "flex", alignItems: "center", padding: "0 3cqh" };
    return (
      <Frame world={world}>
        <div style={{ ...band, top: 0, height: "6.4cqh", borderBottom: "1px solid rgba(236,232,223,0.18)", gap: "4cqh" }}>
          {turn}<Steps gap="1.6cqh" />
          <div style={{ marginLeft: "auto", display: "flex", gap: "4cqh" }}>{PLAYERS.slice(1).map((p) => (
            <span key={p.name} style={{ ...caps, fontSize: "1.3cqh", opacity: p.target ? 1 : 0.7 }}>{p.name} <span style={{ fontSize: "2.2cqh", fontWeight: 200, marginLeft: "0.8cqh", color: p.target ? "#ff8a6a" : INK }}>{p.life}</span></span>
          ))}</div>
        </div>
        <div style={{ ...band, bottom: 0, height: "7.4cqh", borderTop: "1px solid rgba(236,232,223,0.18)", justifyContent: "space-between" }}>
          <div style={{ display: "flex", alignItems: "baseline", gap: "1.6cqh" }}>
            <span style={{ fontSize: "4.4cqh", fontWeight: 200, lineHeight: 1 }}>34</span>
            <span style={{ ...caps, fontSize: "1.2cqh", opacity: 0.55 }}>Aldis · hand 7 · library 62</span>
          </div>
          <div style={{ fontSize: "1.25cqh", opacity: 0.6, maxWidth: "36cqh", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{LOG[LOG.length - 2]}</div>
          <Ask row />
        </div>
      </Frame>
    );
  }
  if (kind === "ledger") {
    const block: CSSProperties = { position: "absolute", background: "#0b0c0e", border: "1px solid rgba(236,232,223,0.22)" };
    const rule = "1px solid rgba(236,232,223,0.14)";
    return (
      <Frame world={world}>
        <div style={{ ...block, left: "2cqh", top: "2cqh", width: "30cqh" }}>
          <div style={{ padding: "1.2cqh 1.6cqh", borderBottom: rule, display: "flex", justifyContent: "space-between" }}>{turn}<span style={{ ...caps, fontSize: "1.4cqh" }}>Attack</span></div>
          {PLAYERS.map((p, i) => (
            <div key={p.name} style={{ padding: "1.1cqh 1.6cqh", borderBottom: i < 3 ? rule : "none", background: p.you ? "rgba(236,232,223,0.06)" : "transparent" }}><Player p={p} wide /></div>
          ))}
        </div>
        <div style={{ ...block, left: "2cqh", bottom: "2cqh", width: "30cqh", padding: "1.2cqh 1.6cqh" }}><Log lines={3} /></div>
        <div style={{ ...block, right: "2cqh", bottom: "2cqh", padding: "1.6cqh 2cqh" }}><Ask /></div>
        <div style={{ ...block, left: "34cqh", top: "2cqh", padding: "1.1cqh 1.6cqh" }}><Steps gap="1.4cqh" /></div>
      </Frame>
    );
  }
  return (
    <Frame world={world}>
      <div style={{ position: "absolute", left: 0, top: 0, bottom: 0, width: "27cqh", background: "rgba(6,7,9,0.92)", borderRight: "1px solid rgba(236,232,223,0.18)", padding: "3cqh 2.4cqh", display: "flex", flexDirection: "column", gap: "3cqh" }}>
        {turn}
        <div style={{ display: "grid", gap: "0.7cqh", ...caps, fontSize: "1.25cqh" }}>
          {STEPS.map((step, i) => <span key={step} style={{ opacity: i === NOW ? 1 : 0.38 }}>{i === NOW ? "— " : ""}{step}</span>)}
        </div>
        <div style={{ display: "grid", gap: "2cqh" }}>{PLAYERS.slice(1).map((p) => <Player key={p.name} p={p} wide />)}</div>
        <div style={{ marginTop: "auto" }}><Log lines={3} /></div>
        <Player p={PLAYERS[0]} wide />
      </div>
      <div style={{ position: "absolute", right: "3cqh", bottom: "3cqh", textShadow: shade }}><Ask /></div>
    </Frame>
  );
}

export function TableChrome() {
  const [world, setWorld] = useState("drevan");
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "w") setWorld((now) => (now === "drevan" ? "wasteland" : "drevan"));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  return (
    <main style={{ background: "#08090b", color: INK, minHeight: "100vh", padding: "32px 24px 80px" }}>
      <div style={{ maxWidth: 1500, margin: "0 auto", display: "grid", gap: 56 }}>
        <header>
          <h1 style={{ fontSize: 22, fontWeight: 500 }}>Interface around the table: four variants</h1>
          <p style={{ opacity: 0.65, marginTop: 8, maxWidth: 760 }}>Same moment in each: your turn, declaring attackers, four players. Press W to switch world.</p>
          <button type="button" onClick={() => setWorld(world === "drevan" ? "wasteland" : "drevan")} style={{ marginTop: 12, textDecoration: "underline", minHeight: 44 }}>World: {world === "drevan" ? "Drevan Table" : "Wasteland"}</button>
        </header>
        {VARIANTS.map((one) => (
          <section key={one.key} data-variant={one.key}>
            <h2 style={{ fontSize: 17, fontWeight: 500 }}>{one.name}</h2>
            <p style={{ opacity: 0.65, margin: "4px 0 14px", maxWidth: 760 }}>{one.idea}</p>
            <Variant kind={one.key} world={world} />
          </section>
        ))}
      </div>
    </main>
  );
}
