// Live checks against a DEV-mode bridge and a real XMage server, no backend and no browser.
// Scripted seats over WebSocket; every frame is validated by protocol-check.mjs and kept (QA_FRAMES=<file> writes
// them as JSON lines). Lobbies are written into the bridge's BRIDGE_DEV_DECKS folder (QA_DEV_DECKS).
import { mkdirSync, writeFileSync, appendFileSync } from "node:fs";
import { join } from "node:path";
import { Checker } from "./protocol-check.mjs";

export const BRIDGE = process.env.QA_BRIDGE || "ws://127.0.0.1:8799";
export const HTTP = BRIDGE.replace(/^ws/, "http");
export const DECKS = process.env.QA_DEV_DECKS;
export const FRAMES = process.env.QA_FRAMES || null;
export const CHECK = new Checker();
export const T0 = Date.now();
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const say = (...a) => console.log(`[${((Date.now() - T0) / 1000).toFixed(1).padStart(6)}s]`, ...a);

if (!DECKS) {
  console.error("QA_DEV_DECKS must name the dev bridge's BRIDGE_DEV_DECKS folder");
  process.exit(2);
}

// ------------------------------------------------------------------ results
export const results = [];
/** status: PASS | FAIL | SETUP (could not set up). evidence: a short text or an object (frames). */
export function verdict(id, status, what, evidence) {
  results.push({ id, status, what, evidence });
  const ev = evidence === undefined ? "" : " :: " + (typeof evidence === "string" ? evidence : JSON.stringify(evidence));
  say(`${status.padEnd(5)} [${id}] ${what}${ev.slice(0, 900)}`);
}
export const check = (id, ok, what, evidence) => verdict(id, ok ? "PASS" : "FAIL", what, evidence);

// ------------------------------------------------------------------ lobbies
let lobbyN = 0;
/** decks: one array per seat of [name, quantity] (board main) or [name, quantity, "commander"]. Returns the dev code. */
export function writeLobby(tag, decks, { ruleLevel = "free", format = "freeform", names = ["Ana", "Bo", "Cy", "Di"] } = {}) {
  const code = `${tag}${Date.now().toString(36)}${lobbyN++}`;
  // Two-faced cards get a back picture, as a deck export from the site has one.
  // (A deck export names both faces, "Front // Back": that is how the bridge knows a back face's picture.)
  const image = (name) => ({ normal: `https://img.example/${encodeURIComponent(name.split(" // ")[0])}.jpg`, artCrop: null,
    back: name.includes(" // ") ? `https://img.example/${encodeURIComponent(name.split(" // ")[1])}.jpg` : null, custom: false });
  mkdirSync(DECKS, { recursive: true });
  writeFileSync(join(DECKS, `dev-${code}.json`), JSON.stringify({
    code: "dev-" + code, name: "QA " + tag, format, ruleLevel,
    seats: decks.map((_, i) => ({ seat: i, userId: null, displayName: names[i] })),
    decks: decks.map((cards, i) => ({
      seat: i, deckId: "qa-" + i, deckName: "QA " + tag + " " + i, sleeve: null, playmat: null,
      cards: cards.map(([name, quantity, board]) => ({ name, setCode: "", collectorNumber: "", quantity, board: board || "main", image: image(name) })),
    })),
  }));
  return code;
}

// ------------------------------------------------------------------ a scripted seat
export class Seat {
  constructor(code, seat, name, seats = 2) {
    this.code = code;
    this.id = String(seat);
    this.name = name;
    this.seats = seats;
    this.frames = [];           // every frame received: { at, m }
    this.state = null;
    this.prompt = null;         // the open prompt, as last sent
    this.promptState = null;    // the state that was current when it arrived
    this.promptAt = 0;
    this.fresh = false;         // a prompt frame arrived that the script has not looked at
    this.flow = null;           // the last { t: "flow" } hold value
    this.flowFrames = [];
    this.logs = [];
    this.errors = [];
    this.manualStatus = new Map();
    this.presence = [];
    this.nudged = [];
    this.beats = 0;
    this.closed = null;
    this.over = null;
    this.asked = [];            // every priority prompt: { turn, step, active, flow, stack, canRespond }
    this.others = [];           // every other prompt: { turn, step, kind, text }
    this.ctx = { viewer: null, lastState: null, lastStateSeq: null };
  }

  async connect() {
    const ws = new WebSocket(`${BRIDGE}/ws?dev=${this.code}:${this.id}:${this.name}&seats=${this.seats}`);
    this.ws = ws;
    this.ctx = { viewer: null, lastState: null, lastStateSeq: null };
    this.closed = null;
    ws.addEventListener("message", (e) => this.on(String(e.data)));
    ws.addEventListener("close", (e) => {
      this.closed = { code: e.code, reason: e.reason };
      this.frames.push({ at: Date.now() - T0, m: { t: "(closed)", code: e.code, reason: e.reason } });
    });
    await new Promise((res, rej) => {
      ws.addEventListener("open", res);
      ws.addEventListener("error", () => rej(new Error("ws error")));
    });
    return this;
  }

  send(m) {
    if (this.ws && this.ws.readyState === 1) this.ws.send(JSON.stringify(m));
  }

  on(raw) {
    const m = JSON.parse(raw);
    const at = Date.now() - T0;
    this.frames.push({ at, m });
    if (FRAMES) appendFileSync(FRAMES, JSON.stringify({ at, lobby: this.code, to: this.id, m }) + "\n");
    CHECK.message(m, this.ctx);
    switch (m.t) {
      case "hello":
        this.ctx.viewer = m.you;
        break;
      case "state":
        this.state = m.state;
        break;
      case "prompt":
        this.prompt = m.prompt;
        this.promptState = this.state;
        this.promptAt = at;
        this.fresh = !!m.prompt;
        if (m.prompt && this.state) {
          const st = this.state;
          if (m.prompt.kind === "priority") {
            this.asked.push({ id: m.prompt.id, turn: st.turn, step: st.step, active: st.activeSeat, flow: m.prompt.flow, stack: st.stack.length, canRespond: m.prompt.canRespond, at });
          } else {
            this.others.push({ id: m.prompt.id, turn: st.turn, step: st.step, active: st.activeSeat, kind: m.prompt.kind, text: m.prompt.text, at });
          }
        }
        break;
      case "flow":
        this.flow = m.hold;
        this.flowFrames.push({ at, hold: m.hold, turn: this.state?.turn, step: this.state?.step, active: this.state?.activeSeat });
        break;
      case "log":
        this.logs.push(m.text);
        break;
      case "error":
        this.errors.push({ at, ...m });
        break;
      case "manual":
        this.manualStatus.set(m.id, m);
        break;
      case "presence":
        this.presence.push(m);
        break;
      case "nudged":
        this.nudged.push({ at, ...m });
        break;
      case "beat":
        this.beats++;
        break;
      case "over":
        this.over = m.winners;
        break;
    }
  }

  me(st = this.state) {
    return st?.seats.find((s) => s.id === this.id);
  }
  other(st = this.state) {
    return st?.seats.find((s) => s.id !== this.id);
  }
  hand(name) {
    return (this.me()?.hand || []).filter((o) => o.name === name);
  }
  field(name) {
    return (this.me()?.battlefield || []).filter((o) => o.name === name);
  }

  answer(answer, id = this.prompt?.id) {
    if (!id) return;
    this.fresh = false;
    this.lastAnswer = { id, answer };
    this.send({ t: "answer", id, answer });
  }

  async waitFor(pred, ms = 15000, what = "condition") {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      try {
        if (pred()) return true;
      } catch {}
      await sleep(40);
    }
    say(`${this.name}: timeout waiting for ${what}`);
    return false;
  }

  /** One action by hand; waits for its final status. */
  async manual(action, ms = 15000) {
    const id = "m" + Math.random().toString(36).slice(2, 9);
    this.send({ t: "manual", id, action });
    await this.waitFor(() => {
      // What the action itself makes the engine ask (a land's "pay 3 life?", a scry) is answered on the way.
      if (this.fresh && this.prompt && this.prompt.kind !== "priority" && this.prompt.kind !== "mulligan") {
        this.asideAnswers = this.asideAnswers || [];
        this.asideAnswers.push({ kind: this.prompt.kind, text: this.prompt.text });
        this.answer(defaultAnswer(this, this.prompt, this.state));
      }
      const r = this.manualStatus.get(id);
      return r && r.status !== "asking" && r.status !== "queued";
    }, ms, "manual " + action.kind);
    return this.manualStatus.get(id) || { status: "timeout" };
  }

  /** Draws by hand until the hand holds what `need` asks ({ name: count }); returns false when it never did. */
  async drawUntil(need, max = 60) {
    const has = () => Object.entries(need).every(([n, c]) => this.hand(n).length >= c);
    for (let drawn = 0; !has() && drawn < max; drawn += 10) {
      const before = this.me().hand.length;
      const r = await this.manual({ kind: "draw", count: 10 });
      if (r.status !== "done") return false;
      await this.waitFor(() => this.me().hand.length >= before + 10, 8000, "the drawn cards");
    }
    return has();
  }

  /** Moves cards of that name from hand to the battlefield by hand; returns the permanents (may be fewer). */
  async put(name, count = 1, extra = {}) {
    const before = new Set(this.me().battlefield.map((o) => o.id));
    const cards = this.hand(name).slice(0, count);
    for (const c of cards) {
      const r = await this.manual({ kind: "move", object: c.id, to: "battlefield", ...extra });
      if (r.status !== "done") say(`${this.name}: move ${name} -> battlefield: ${r.status} ${r.message || ""}`);
    }
    await this.waitFor(() => this.me().battlefield.filter((o) => !before.has(o.id)).length >= cards.length, 8000, name + " on the battlefield");
    return this.me().battlefield.filter((o) => !before.has(o.id));
  }

  close() {
    try {
      this.ws.close(1000, "bye");
    } catch {}
  }
}

/** What a seat answers when the scenario has nothing to say. End turn in its own main phases, pass elsewhere. */
export function defaultAnswer(s, p, st) {
  switch (p.kind) {
    case "mulligan":
      return { kind: "mulligan", keep: true };
    case "priority":
      if (p.flow === "main" || p.flow === "afterCombat") return { kind: "pass", until: "endOfTurn" };
      return { kind: "pass" };
    case "yesNo":
      return { kind: "yesNo", value: false };
    case "pick":
      return { kind: "pick", ids: [...p.objects, ...p.seats].slice(0, Math.max(p.min, 0)) };
    case "choice":
      return { kind: "choice", keys: [p.options[0].key] };
    case "number":
      return { kind: "number", value: p.min };
    case "order":
      return { kind: "order", ids: p.objects };
    case "piles":
      return { kind: "piles", pile: 0 };
    case "mana":
      return { kind: "mana", done: true };
    case "attackers":
      return { kind: "attackers", attacks: [] };
    case "blockers":
      return { kind: "blockers", blocks: [] };
    case "distribute": {
      const amounts = {};
      let left = p.total;
      p.among.forEach((k, i) => {
        const n = Math.min(left, p.limits ? p.limits[i].min : 0);
        amounts[k] = n;
        left -= n;
      });
      amounts[p.among[p.among.length - 1]] += left;
      return { kind: "distribute", amounts };
    }
  }
  return null;
}

/**
 * Runs the game: whenever a seat has a prompt the script has not looked at, `handler(seat, prompt, state)` is
 * awaited. It returns an answer, "wait" (it answered or will later), or nothing for the default answer.
 * Ends when `until()` is true, the game is over or `ms` ran out (returns false then).
 */
export async function drive(seats, handler, until, ms = 120000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (until()) return true;
    if (seats.some((s) => s.over)) return until();
    let did = false;
    for (const s of seats) {
      if (!s.fresh || !s.prompt) continue;
      // The state that belongs to a prompt arrives just before it; give a late frame a moment.
      if (Date.now() - T0 - s.promptAt < 25) continue;
      s.fresh = false;
      did = true;
      const p = s.prompt;
      const st = s.state;
      let a;
      try {
        a = await handler(s, p, st);
      } catch (e) {
        say(`${s.name}: script error ${e.stack}`);
        return false;
      }
      if (a === "wait") continue;
      if (a === undefined || a === null) a = defaultAnswer(s, p, st);
      if (a && s.prompt && s.prompt.id === p.id) s.answer(a, p.id);
      else if (a && s.prompt) s.answer(a);       // the prompt was sent again under a new id while the script worked
    }
    if (!did) await sleep(15);
  }
  say("drive: time ran out");
  return until();
}

export async function open2(tag, decks, opts) {
  const code = writeLobby(tag, decks, opts);
  const names = (opts && opts.names) || ["Ana", "Bo"];
  const a = await new Seat(code, 0, names[0]).connect();
  const b = await new Seat(code, 1, names[1]).connect();
  return [a, b, code];
}

export async function debugRoom(code) {
  try {
    const r = await fetch(`${HTTP}/debug/rooms`);
    const all = await r.json();
    return all.find((x) => x.code === "dev-" + code) || null;
  } catch {
    return null;
  }
}

export function endGame(seats) {
  try {
    seats[0].send({ t: "concede" });
  } catch {}
}

export const brief = (a) => a.map((x) => `T${x.turn} ${x.step} ${x.flow ?? x.kind}${x.stack ? " stack" + x.stack : ""}`).join(" | ");

export function report(title) {
  console.log(`\n================ ${title} ================`);
  for (const r of results) console.log(`${r.status.padEnd(5)} [${r.id}] ${r.what}`);
  const v = CHECK.report();
  console.log(`protocol violations: ${v.length}`);
  for (const x of v) console.log(`  ${x.count}x ${x.rule} :: ${x.sample.slice(0, 300)}`);
  console.log("frames by type: " + JSON.stringify(CHECK.counts));
  const failed = results.filter((r) => r.status === "FAIL").length;
  console.log(`${results.filter((r) => r.status === "PASS").length} passed, ${failed} failed, ${results.filter((r) => r.status === "SETUP").length} could not be set up`);
  return failed;
}
