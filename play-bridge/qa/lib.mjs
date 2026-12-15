// QA harness for Eregion Play: the real backend's HTTP API and scripted WebSocket players on the real bridge.
// Every message a player receives is validated by protocol-check.mjs and kept for the report.
import { deflateSync, crc32 } from "node:zlib";
import { randomUUID } from "node:crypto";
import { readFileSync, appendFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { Checker } from "./protocol-check.mjs";

export const API = process.env.QA_API || "http://127.0.0.1:8093";
export const BRIDGE = process.env.QA_BRIDGE || "ws://127.0.0.1:8797";
export const CHECK = new Checker();
export const T0 = Date.now();
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const LOGFILE = process.env.QA_LOGFILE || null;

export function say(who, text) {
  const line = `${((Date.now() - T0) / 1000).toFixed(2).padStart(7)}s [${who}] ${text}`;
  console.log(line);
}

// ------------------------------------------------------------------ HTTP
export async function call(method, path, { token, body, raw, ctype, headers = {} } = {}) {
  const h = { ...headers };
  let data;
  if (body !== undefined) {
    data = JSON.stringify(body);
    h["Content-Type"] = "application/json";
  }
  if (raw !== undefined) {
    data = raw;
    h["Content-Type"] = ctype;
  }
  if (token) h.Authorization = "Bearer " + token;
  const res = await fetch(API + path, { method, headers: h, body: data, redirect: "manual" });
  const buf = Buffer.from(await res.arrayBuffer());
  let json = null;
  try {
    json = JSON.parse(buf.toString("utf8"));
  } catch {}
  return { status: res.status, headers: res.headers, json, text: buf.toString("utf8").slice(0, 400), bytes: buf.length };
}

export async function register(name) {
  const email = `qa-${randomUUID().slice(0, 8)}@example.com`;
  const r = await call("POST", "/api/auth/register", { body: { email, password: "qa-" + randomUUID(), displayName: name } });
  const cookie = r.headers.get("set-cookie") || "";
  const m = cookie.match(/eregion_session=([^;]+)/);
  if (r.status >= 300 || !m) throw new Error(`register ${name}: ${r.status} ${r.text}`);
  return { name, token: m[1], id: r.json.id };
}

/** cards.json from seed_cards.py: name -> {id, set, number} */
export function loadCards(path) {
  return JSON.parse(readFileSync(path, "utf8"));
}

/** Deck lines from a deck TSV: [{name, qty, board}] for main and commander boards. */
export function tsvDeck(path) {
  const lines = readFileSync(path, "utf8").split("\n");
  let header = null;
  const out = [];
  for (const l of lines) {
    const c = l.split("\t");
    if (c[0] === "board") {
      header = c;
      continue;
    }
    if (!header || c.length < 6) continue;
    if (c[0] !== "main" && c[0] !== "commander") continue;
    out.push({ name: c[2], qty: parseInt(c[1], 10), board: c[0] });
  }
  return out;
}

/** lines: [{name, qty, board, custom?: customPrintingId, copy?}] */
export async function createDeck(user, cards, name, lines, format = "commander") {
  const body = {
    name,
    format,
    cards: lines.map((l) => {
      const card = cards[l.name];
      if (!card) throw new Error("card not seeded: " + l.name);
      return { cardId: card.id, quantity: l.qty, board: l.board, customPrintingId: l.custom || null, copy: l.copy || 1 };
    }),
  };
  const r = await call("POST", "/api/decks", { token: user.token, body });
  if (r.status !== 201) throw new Error(`create deck ${name}: ${r.status} ${r.text}`);
  return r.json.id;
}

export function png(width, height, rgb = [0x20, 0x60, 0x90]) {
  const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(width * 3).map((_, i) => rgb[i % 3])]);
  const raw = Buffer.concat(Array.from({ length: height }, () => row));
  const chunk = (kind, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const kd = Buffer.concat([Buffer.from(kind), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(kd) >>> 0);
    return Buffer.concat([len, kd, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

export function multipart(fields, file) {
  const boundary = "----qa" + randomUUID().replace(/-/g, "");
  const parts = [];
  for (const [k, v] of Object.entries(fields)) parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`));
  if (file) parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="x.png"\r\nContent-Type: image/png\r\n\r\n`), file, Buffer.from("\r\n"));
  parts.push(Buffer.from(`--${boundary}--\r\n`));
  return { raw: Buffer.concat(parts), ctype: "multipart/form-data; boundary=" + boundary };
}

// ------------------------------------------------------------------ lobby
export async function lobbyFor(users, decks, { format = "commander", maxSeats } = {}) {
  const host = users[0];
  let r = await call("POST", "/api/play/lobbies", { token: host.token, body: { name: "QA " + users.length + " seats", format, maxSeats: maxSeats || Math.max(2, users.length) } });
  if (r.status !== 201) throw new Error(`create lobby: ${r.status} ${r.text}`);
  const code = r.json.code;
  for (const u of users.slice(1)) {
    r = await call("POST", `/api/play/lobbies/${code}/join`, { token: u.token });
    if (r.status !== 200) throw new Error(`join ${u.name}: ${r.status} ${r.text}`);
  }
  for (let i = 0; i < users.length; i++) {
    r = await call("PUT", `/api/play/lobbies/${code}/seat`, { token: users[i].token, body: { deckId: decks[i], ready: true } });
    if (r.status !== 200) throw new Error(`seat ${users[i].name}: ${r.status} ${r.text}`);
  }
  r = await call("POST", `/api/play/lobbies/${code}/start`, { token: host.token, body: { engine: "xmage", room: code } });
  if (r.status !== 200) throw new Error(`start: ${r.status} ${r.text}`);
  const seatOf = {};
  for (const s of r.json.seats) seatOf[s.userId] = String(s.seat);
  return { code, lobby: r.json, seatOf };
}

export async function ticket(user, code) {
  const r = await call("POST", `/api/play/lobbies/${code}/ticket`, { token: user.token });
  if (r.status !== 200) return { status: r.status, error: r.text };
  return { status: 200, ticket: r.json.ticket, expiresAt: r.json.expiresAt };
}

// ------------------------------------------------------------------ the scripted player
export class Player {
  constructor(user, code, opts = {}) {
    this.user = user;
    this.code = code;
    this.name = user.name;
    this.opts = opts;
    this.messages = [];
    this.state = null;
    this.prompt = null;
    this.you = null;
    this.over = null;
    this.closed = null;
    this.errors = [];
    this.ctx = { viewer: null, lastState: null, lastStateSeq: null };
    this.strategy = opts.strategy || defaultStrategy;
    this.paused = false;
    this.turnStats = {}; // turn -> {priority, idle}
    this.tried = new Set();
    this.triedTurn = -1;
    this.landTurn = -1;
    this.casts = 0;
    this.onMessage = null;
    this.answerLog = [];
    this.promptCount = 0;
    this.manaRepeat = { key: null, n: 0 };
    this.connections = 0;
  }

  async connect(ticketValue) {
    this.connections++;
    this.ctx = { viewer: null, lastState: null, lastStateSeq: null, firstTypes: [] };
    this.closed = null;
    const ws = new WebSocket(`${BRIDGE}/ws?ticket=${encodeURIComponent(ticketValue)}`);
    this.ws = ws;
    await new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error("ws open timeout")), 20000);
      ws.addEventListener("open", () => {
        clearTimeout(t);
        resolve();
      });
      ws.addEventListener("error", (e) => {
        clearTimeout(t);
        reject(new Error("ws error " + (e.message || "")));
      });
    });
    ws.addEventListener("message", (e) => this.handle(String(e.data)));
    ws.addEventListener("close", (e) => {
      this.closed = { code: e.code, reason: e.reason };
      if (this.ws === ws) this.ws = null;
    });
  }

  async connectWithTicket() {
    const t = await ticket(this.user, this.code);
    if (t.status !== 200) throw new Error(`${this.name} ticket: ${t.status} ${t.error}`);
    await this.connect(t.ticket);
  }

  send(m) {
    if (this.ws && this.ws.readyState === 1) this.ws.send(JSON.stringify(m));
  }

  disconnect() {
    if (this.ws) this.ws.close(1000, "bye");
  }

  answer(id, answer) {
    this.answerLog.push({ id, answer, turn: this.state?.turn });
    this.send({ t: "answer", id, answer });
  }

  handle(raw) {
    let m;
    try {
      m = JSON.parse(raw);
    } catch {
      CHECK.v("message is not JSON", raw);
      return;
    }
    const at = Date.now() - T0;
    this.messages.push({ at, m });
    if (LOGFILE) appendFileSync(LOGFILE, JSON.stringify({ at, p: this.name, m }) + "\n");
    if (this.ctx.firstTypes && this.ctx.firstTypes.length < 4 && m.t !== "log") this.ctx.firstTypes.push(m.t === "prompt" && m.prompt === null ? "prompt(null)" : m.t);
    CHECK.message(m, this.ctx);
    switch (m.t) {
      case "hello":
        this.you = m.you;
        this.ctx.viewer = m.you;
        break;
      case "state":
        this.state = m.state;
        break;
      case "prompt":
        this.prompt = m.prompt;
        if (m.prompt) this.onPrompt(m.prompt);
        break;
      case "error":
        this.errors.push(m);
        if (this.opts.verbose !== false) say(this.name, "error " + raw.slice(0, 300));
        break;
      case "over":
        this.over = m.winners;
        say(this.name, "over " + raw);
        break;
    }
    if (this.onMessage) this.onMessage(m, this);
  }

  me(s = this.state) {
    return s?.seats.find((x) => x.id === this.you);
  }

  hasAction(s = this.state) {
    if (!s) return false;
    const objs = [...s.stack, ...s.seats.flatMap((x) => [...(x.hand || []), ...x.battlefield, ...x.graveyard, ...x.exile, ...x.command])];
    return objs.some((o) => o.canAct);
  }

  onPrompt(p) {
    this.promptCount++;
    if (p.kind === "priority" && this.state) {
      const turn = this.state.turn;
      const st = (this.turnStats[turn] = this.turnStats[turn] || { priority: 0, idle: 0, active: this.state.activeSeat === this.you });
      st.priority++;
      if (!this.hasAction()) st.idle++;
    }
    if (this.paused) return;
    const delay = this.opts.delay ?? 30;
    const id = p.id;
    setTimeout(() => {
      if (this.prompt?.id !== id || this.paused) return;
      let a;
      try {
        a = this.strategy(p, this);
      } catch (e) {
        say(this.name, "strategy threw " + e.stack);
        return;
      }
      if (!a) return;
      if (a.t) this.send(a);
      else this.answer(id, a);
    }, delay);
  }

  async waitFor(pred, ms = 30000, what = "condition") {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      if (pred()) return true;
      await sleep(100);
    }
    say(this.name, "timeout waiting for " + what);
    return false;
  }
}

// ------------------------------------------------------------------ default play
export function objectsOf(s) {
  return [...s.stack, ...s.seats.flatMap((x) => [...(x.hand || []), ...x.battlefield, ...x.graveyard, ...x.exile, ...x.command])];
}

export function findObj(s, id) {
  return s ? objectsOf(s).find((o) => o.id === id) : undefined;
}

/** A sensible scripted player: land, then castable spells (commander included) in its main phases; attacks; blocks. */
export function defaultStrategy(p, pl) {
  const s = pl.state;
  switch (p.kind) {
    case "mulligan":
      return { kind: "mulligan", keep: true };
    case "yesNo":
      return { kind: "yesNo", value: pl.opts.yes ? pl.opts.yes(p) : false };
    case "pick": {
      const want = Math.max(1, p.min);
      const opp = (id) => {
        const o = findObj(s, id);
        return o && o.controller !== pl.you;
      };
      const hostile = /damage|destroy|exile|discard|counter|sacrifice/i.test(p.text) && !/your hand|you control/i.test(p.text);
      let objs = [...p.objects];
      if (hostile) objs.sort((a, b) => Number(opp(b)) - Number(opp(a)));
      let seats = [...p.seats];
      if (hostile || /opponent|attack/i.test(p.text)) seats = seats.filter((x) => x !== pl.you).concat(seats.filter((x) => x === pl.you));
      // The bridge re-sends the same pick when the engine silently refused the last one (see report): try the next candidates.
      const key = p.text + "|" + p.objects.join(",") + "|" + p.seats.join(",");
      pl.pickRepeat = pl.pickRepeat && pl.pickRepeat.key === key ? { key, n: pl.pickRepeat.n + 1 } : { key, n: 0 };
      const all = [...objs, ...seats];
      if (pl.pickRepeat.n > 0) pl.repeatedPicks = (pl.repeatedPicks || 0) + 1;
      if (pl.pickRepeat.n >= all.length || pl.pickRepeat.n > 40) {
        if (p.min === 0) return { kind: "pick", ids: [] };
        if (p.cancellable) return { t: "cancel", id: p.id };
      }
      const start = (pl.pickRepeat.n * want) % Math.max(1, all.length);
      const ids = [...all.slice(start), ...all.slice(0, start)].slice(0, want);
      return { kind: "pick", ids };
    }
    case "order":
      return { kind: "order", ids: p.objects };
    case "choice": {
      const opt = p.options.find((o) => !/^(cancel|done)$/i.test(o.label)) || p.options[0];
      return { kind: "choice", keys: [opt.key] };
    }
    case "number":
      return { kind: "number", value: p.min };
    case "piles":
      return { kind: "piles", pile: 0 };
    case "distribute": {
      const amounts = {};
      p.among.forEach((k, i) => (amounts[k] = i === 0 ? p.total : 0));
      return { kind: "distribute", amounts };
    }
    case "mana": {
      const key = p.text + JSON.stringify(p.pool) + JSON.stringify(p.payable);
      pl.manaRepeat = pl.manaRepeat.key === key ? { key, n: pl.manaRepeat.n + 1 } : { key, n: 0 };
      if (pl.manaRepeat.n >= 3) return { t: "cancel", id: p.id };
      if (p.pool.length) return { kind: "mana", pool: p.pool[0] };
      if (p.payable.length) return { kind: "mana", source: p.payable[0] };
      return { t: "cancel", id: p.id };
    }
    case "attackers": {
      const def = pl.opts.attackTarget ? pl.opts.attackTarget(p, pl) : nextOpponent(p, pl);
      if (!def || pl.opts.noAttack) return { kind: "attackers", attacks: [] };
      const attacks = p.canAttack
        .filter((id) => {
          const o = findObj(s, id);
          return o && Number(o.power || 0) >= 1;
        })
        .map((attacker) => ({ attacker, defender: def }));
      return { kind: "attackers", attacks };
    }
    case "blockers": {
      const blocks = [];
      const used = new Set();
      // The same blockers prompt back (the bridge refused the block): do not send the same block for ever.
      const blockKey = JSON.stringify([s.turn, p.canBlock, p.attackers]);
      pl.blockRepeat = pl.blockRepeat && pl.blockRepeat.key === blockKey ? { key: blockKey, n: pl.blockRepeat.n + 1 } : { key: blockKey, n: 0 };
      if (pl.blockRepeat.n >= 1) return { kind: "blockers", blocks };
      for (const a of p.attackers) {
        const att = findObj(s, a);
        for (const b of p.canBlock) {
          if (used.has(b)) continue;
          const bo = findObj(s, b);
          if (att && bo && Number(bo.toughness || 0) > Number(att.power || 0)) {
            blocks.push({ blocker: b, attacker: a });
            used.add(b);
            break;
          }
        }
      }
      return { kind: "blockers", blocks };
    }
    case "priority":
      return priorityPlay(p, pl);
  }
  return null;
}

export function nextOpponent(p, pl) {
  const seats = p.defenders.filter((d) => /^\d+$/.test(d));
  if (!seats.length) return null;
  const me = Number(pl.you);
  seats.sort((a, b) => ((Number(a) - me + 100) % 100) - ((Number(b) - me + 100) % 100));
  return seats[0];
}

export function priorityPlay(p, pl) {
  const s = pl.state;
  if (!s) return { kind: "pass" };
  const myTurn = s.activeSeat === pl.you;
  if (s.turn !== pl.triedTurn) {
    pl.triedTurn = s.turn;
    pl.tried.clear();
  }
  if (myTurn && (s.phase === "main1" || s.phase === "main2") && s.stack.length === 0 && pl.tried.size < (pl.opts.maxActsPerTurn ?? 5)) {
    const me = pl.me(s);
    const cands = [...(me.hand || []), ...me.command].filter((o) => o.canAct && !pl.tried.has(o.id));
    const land = cands.find((o) => /Land/.test(o.typeLine));
    if (land && pl.landTurn !== s.turn) {
      pl.landTurn = s.turn;
      pl.tried.add(land.id);
      return { kind: "act", object: land.id };
    }
    const prefer = pl.opts.prefer || ((o) => (o.isCommander ? 100 : 0) + (/Creature/.test(o.typeLine) ? 10 : 0));
    const spells = cands.filter((o) => !/Land/.test(o.typeLine)).sort((a, b) => prefer(b) - prefer(a));
    if (spells.length) {
      pl.tried.add(spells[0].id);
      pl.casts++;
      return { kind: "act", object: spells[0].id };
    }
  }
  return { kind: "pass" };
}

/** One connection made with the Python probe (see ws_probe.py): {messages, close}. */
export function probe(query, seconds = 4) {
  const out = execFileSync("python3", [new URL("./ws_probe.py", import.meta.url).pathname, `${BRIDGE}/ws?${query}`, String(seconds)], { encoding: "utf8" });
  return JSON.parse(out);
}

export function brief(pr) {
  return JSON.stringify({ messages: pr.messages.slice(0, 4).map((m) => (m.t === "error" ? `error ${m.code}: ${m.message}` : m.t === "hello" ? `hello you=${m.you}` : m.t)), n: pr.messages.length, close: pr.close });
}
