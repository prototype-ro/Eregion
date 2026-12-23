// Manual mode, end to end: two dev seats on a bridge with BRIDGE_MANUAL_ENGINE=on against an XMage server that runs
// play-engine-ext. Every step sends one {t:"manual"} and checks the reply, both players' states and the log.
//
//   QA_BRIDGE=ws://127.0.0.1:8798 QA_LOBBY=mq1 node qa/manual.mjs          (lobby file dev-mq1.json, ruleLevel relaxed)
//   QA_BRIDGE=ws://127.0.0.1:8798 QA_LOBBY=mq2 QA_EXPECT=strict node qa/manual.mjs
//
// With QA_DEV_DECKS=<the bridge's BRIDGE_DEV_DECKS> the script writes its own lobby file (a new code every run, the
// rule level of QA_EXPECT), so no dev-mq1.json has to be there.
//
// Needs Node 22+ (global WebSocket). Exit code 1 when any check failed.

const BRIDGE = process.env.QA_BRIDGE || "ws://127.0.0.1:8798";
const EXPECT = process.env.QA_EXPECT || "relaxed";
const LOBBY = process.env.QA_DEV_DECKS ? "mq" + Date.now().toString(36) : process.env.QA_LOBBY || "mq1";
if (process.env.QA_DEV_DECKS) {
  const { mkdirSync, writeFileSync } = await import("node:fs");
  const { join } = await import("node:path");
  const image = (n) => ({ normal: `https://img.example/${encodeURIComponent(n.split(" // ")[0])}.jpg`, artCrop: null, back: n.includes(" // ") ? `https://img.example/${encodeURIComponent(n.split(" // ")[1])}.jpg` : null, custom: false });
  // One copy of each creature: the script finds its permanents by name.
  const creatures = ["Grizzly Bears", "Hill Giant", "Craw Wurm", "Runeclaw Bear", "Centaur Courser", "Gnarled Mass", "Spined Wurm", "Trained Armodon",
    "Alpine Grizzly", "Balduvian Bears", "Forest Bear", "Golden Bear", "Elvish Warrior", "Nessian Courser", "Rumbling Baloth", "Kalonian Tusker",
    "Pillarfield Ox", "Siege Mastodon", "Barbary Apes", "Cylian Elf", "Scaled Wurm", "Vastwood Gorger", "Stampeding Rhino", "Norwood Ranger"];
  const cards = [["Forest", 40], ...creatures.map((n) => [n, 1]), ["Kessig Prowler // Sinuous Predator", 12]]
    .map(([name, quantity]) => ({ name, setCode: "", collectorNumber: "", quantity, board: "main", image: image(name) }));
  mkdirSync(process.env.QA_DEV_DECKS, { recursive: true });
  writeFileSync(join(process.env.QA_DEV_DECKS, `dev-${LOBBY}.json`), JSON.stringify({
    code: "dev-" + LOBBY, name: "QA manual", format: "freeform", ruleLevel: EXPECT,
    seats: [{ seat: 0, userId: null, displayName: "Rodrigo" }, { seat: 1, userId: null, displayName: "Ana" }],
    decks: [0, 1].map((seat) => ({ seat, deckId: "qa-" + seat, deckName: "QA manual " + seat, sleeve: null, playmat: null, cards })),
  }));
}
const T0 = Date.now();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const say = (...a) => console.log(`[${((Date.now() - T0) / 1000).toFixed(1)}s]`, ...a);
let failures = 0;
let passes = 0;
function check(ok, what, extra) {
  if (ok) {
    passes++;
    say("PASS", what);
  } else {
    failures++;
    say("FAIL", what, extra === undefined ? "" : JSON.stringify(extra).slice(0, 400));
  }
}

class Seat {
  constructor(seat, name) {
    this.seat = String(seat);
    this.name = name;
    this.state = null;
    this.prompt = null;
    this.logs = [];
    this.manual = new Map();
    this.errors = [];
    this.hold = false; // keep priority prompts open (the test acts at them)
    this.approve = true;
    this.approvals = [];
  }
  async connect() {
    const ws = new WebSocket(`${BRIDGE}/ws?dev=${LOBBY}:${this.seat}:${this.name}`);
    this.ws = ws;
    await new Promise((res, rej) => {
      ws.addEventListener("open", res);
      ws.addEventListener("error", () => rej(new Error("ws error")));
    });
    ws.addEventListener("message", (e) => this.on(JSON.parse(String(e.data))));
  }
  send(m) {
    this.ws.send(JSON.stringify(m));
  }
  me() {
    return this.state?.seats.find((s) => s.id === this.seat);
  }
  other() {
    return this.state?.seats.find((s) => s.id !== this.seat);
  }
  on(m) {
    switch (m.t) {
      case "state":
        this.state = m.state;
        if (this.cast && m.state.stack.some((o) => o.name === this.cast.name)) this.sawOnStack = this.cast.id;
        break;
      case "prompt":
        this.prompt = m.prompt;
        if (process.env.QA_DEBUG && (this.play || this.stackProbe) && m.prompt) say(this.name, "prompt", m.prompt.kind, this.state?.step, "stack:", (this.state?.stack || []).map((o) => o.name).join(","));
        if (m.prompt) setTimeout(() => this.auto(m.prompt), 40);
        break;
      case "log":
        this.logs.push(m.text);
        break;
      case "manual":
        this.manual.set(m.id, m);
        // The priority prompt shown when the action was sent still stands (the engine asked the same again): pass it now.
        if (m.id === "onstack" && m.status === "done" && this.prompt?.kind === "priority") {
          const pid = this.prompt.id;
          setTimeout(() => this.prompt?.id === pid && this.send({ t: "answer", id: pid, answer: { kind: "pass" } }), 50);
        }
        if (m.status !== "asking" && m.status !== "queued") say(this.name, "manual", m.id, m.status, m.message || "");
        break;
      case "error":
        this.errors.push(m);
        say(this.name, "error", m.code, m.message);
        break;
    }
  }
  auto(p) {
    if (this.prompt?.id !== p.id) return;
    const a = (answer) => this.send({ t: "answer", id: p.id, answer });
    switch (p.kind) {
      case "mulligan":
        return a({ kind: "mulligan", keep: true });
      case "priority": {
        const probe = this.stackProbe && this.stackProbe();
        if (probe && !this.stackManual && this.state?.stack.some((o) => o.name === probe)) {
          // A manual action while the spell waits on the stack: the engine asks priority again, the spell still resolves.
          this.stackManual = "onstack";
          this.lifeBeforeStackManual = this.me().life;
          this.send({ t: "manual", id: "onstack", action: { kind: "life", seat: this.seat, delta: 1 } });
          return;
        }
        if (this.play && !this.cast && this.state?.activeSeat === this.seat && /main/.test(this.state.phase) && this.state.stack.length === 0) {
          const c = this.me().hand.find((o) => o.canAct && /Creature/.test(o.typeLine));
          if (c) {
            this.cast = c;
            return a({ kind: "act", object: c.id });
          }
        }
        if (this.hold && !this.play) return;
        return a({ kind: "pass" });
      }
      case "yesNo":
        if (p.purpose === "manualApproval") {
          this.approvals.push(p);
          return a({ kind: "yesNo", value: this.approve });
        }
        return a({ kind: "yesNo", value: false });
      case "pick":
        return a({ kind: "pick", ids: [...p.objects, ...p.seats].slice(0, Math.max(p.min, p.purpose === "mulliganBottom" ? p.min : 0) || (p.min > 0 ? p.min : 0)) });
      case "order":
        return a({ kind: "order", ids: p.objects });
      case "choice":
        return a({ kind: "choice", keys: [p.options[0].key] });
      case "number":
        return a({ kind: "number", value: p.min });
      case "attackers": {
        if (!this.play) return a({ kind: "attackers", attacks: [] });
        const def = p.defenders.find((d) => d !== this.seat && /^\d+$/.test(d));
        const attacks = p.canAttack.filter((x) => Number(find(this.state, x)?.power || 0) >= 1).map((attacker) => ({ attacker, defender: def }));
        if (attacks.length && !this.attacked) {
          this.attacked = true;
          this.lifeAtAttack = this.other().life;
        }
        return a({ kind: "attackers", attacks });
      }
      case "blockers":
        return a({ kind: "blockers", blocks: [] });
      case "mana":
        if (this.play && p.payable.length) return a({ kind: "mana", source: p.payable[0] });
        if (this.play && p.pool.length) return a({ kind: "mana", pool: p.pool[0] });
        return this.send({ t: "cancel", id: p.id });
      case "piles":
        return a({ kind: "piles", pile: 0 });
      case "distribute": {
        const amounts = {};
        p.among.forEach((k, i) => (amounts[k] = i === 0 ? p.total : 0));
        return a({ kind: "distribute", amounts });
      }
    }
  }
  async waitFor(pred, ms = 20000, what = "condition") {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      try {
        if (pred()) return true;
      } catch {}
      await sleep(80);
    }
    say(this.name, "timeout waiting for", what);
    return false;
  }
  /** Sends a manual action and waits for its final status. */
  async act(action, ms = 20000) {
    const id = "t" + Math.random().toString(36).slice(2, 8);
    this.send({ t: "manual", id, action });
    await this.waitFor(() => {
      const r = this.manual.get(id);
      return r && r.status !== "asking" && r.status !== "queued";
    }, ms, "manual " + action.kind);
    return this.manual.get(id) || { status: "timeout" };
  }
}

const objs = (st) => (st ? st.seats.flatMap((s) => ["hand", "battlefield", "graveyard", "exile", "command"].flatMap((z) => (s[z] || []).map((o) => ({ ...o, zone: z, zoneSeat: s.id })))) : []);
const find = (st, id) => objs(st).find((o) => o.id === id);

async function main() {
  const A = new Seat(0, "Rodrigo");
  const B = new Seat(1, "Ana");
  A.hold = true;
  await A.connect();
  await B.connect();
  say("connected to", BRIDGE, "lobby", LOBBY);

  // The first priority of the game for seat 0, after the opening hands.
  const ready = await A.waitFor(() => A.state?.stage === "playing" && A.prompt?.kind === "priority", 120000, "first priority");
  check(ready, "seat 0 reaches a priority prompt in the game");
  if (!ready) return finish(A, B);
  say("turn", A.state.turn, A.state.step, "active", A.state.activeSeat);

  if (EXPECT === "strict") {
    check(JSON.stringify(A.state.manual) === JSON.stringify({ level: "strict", ask: false }), "strict: state.manual is {level: strict, ask: false}", A.state.manual);
    check(A.state.seats.every((s) => s.manual === undefined), "strict: no seat has manual keys");
    check(!objs(A.state).some((o) => o.manual), "strict: no object has manual keys");
    const card = A.me().hand[0];
    const r = await A.act({ kind: "move", object: card.id, to: "graveyard" });
    check(r.status === "refused" && /rules only/.test(r.message), "strict: a move is refused", r);
    check(A.me().hand.some((o) => o.id === card.id), "strict: the card stayed in hand");
    const d = await A.act({ kind: "roll", sides: 20 });
    check(d.status === "done" && A.logs.some((l) => /rolls a d20: \d+ \(manual\)/.test(l)), "strict: dice still roll", d);
    return finish(A, B);
  }

  // --- what the state offers
  const st = A.state;
  check(st.manual && st.manual.level === EXPECT && st.manual.ask === (EXPECT === "relaxed"), "state.manual names the level", st.manual);
  check(A.me().manual.includes("draw") && A.me().manual.includes("token"), "own seat offers draw and token", A.me().manual);
  check(JSON.stringify(A.other().manual) === JSON.stringify(["life", "counters"]), "other seat offers life and counters only", A.other().manual);
  check(A.me().hand.every((o) => o.manual && o.manual.includes("toBattlefield")), "every own hand card offers toBattlefield");
  check(A.other().hand === null, "the other hand stays hidden");
  check(B.state.manual && B.me().hand.every((o) => o.manual), "seat 1 gets its own manual keys");

  // --- draw by hand, logged to everyone
  const handBefore = A.me().hand.length;
  let r = await A.act({ kind: "draw", count: 20 });
  check(r.status === "done", "draw 20: done", r);
  await A.waitFor(() => A.me().hand.length === handBefore + 20, 8000, "hand +20");
  check(A.me().hand.length === handBefore + 20, `hand ${handBefore} -> ${A.me().hand.length}`);
  await B.waitFor(() => B.logs.some((l) => /draws 20 cards \(manual\)/.test(l)), 5000, "log");
  check(B.logs.some((l) => /Rodrigo draws 20 cards \(manual\)/.test(l)), "the other player reads 'Rodrigo draws 20 cards (manual)'", B.logs.slice(-3));
  check(!B.logs.some((l) => /eregion-manual/.test(l)) && !A.logs.some((l) => /eregion-manual/.test(l)), "no wire text reaches a log");

  // --- move: lands and creatures from hand to the battlefield
  const forests = A.me().hand.filter((o) => o.name === "Forest").slice(0, 3);
  for (const f of forests) {
    r = await A.act({ kind: "move", object: f.id, to: "battlefield" });
    check(r.status === "done", "Forest hand -> battlefield", r);
  }
  await A.waitFor(() => A.me().battlefield.filter((o) => o.name === "Forest").length >= forests.length, 5000, "forests");
  await B.waitFor(() => B.other().battlefield.filter((o) => o.name === "Forest").length >= forests.length, 5000, "forests seen");
  check(B.other().battlefield.filter((o) => o.name === "Forest").length >= forests.length, "the other player sees the forests");
  await B.waitFor(() => B.logs.filter((l) => /moves Forest from .*hand to the battlefield.*\(manual\)/.test(l)).length >= forests.length, 3000, "move logs");
  await sleep(300);
  check(!B.logs.some((l) => /puts Forest .*onto the Battlefield/i.test(l)), "no engine line beside the manual move", B.logs.filter((l) => /Forest/.test(l)).slice(-4));
  check(B.logs.filter((l) => /moves Forest from .*hand to the battlefield.*\(manual\)/.test(l)).length === forests.length, "exactly one (manual) line per move", B.logs.filter((l) => /Forest/.test(l)).slice(-4));
  const creatures = A.me().hand.filter((o) => /Creature/.test(o.typeLine) && o.name !== "Kessig Prowler" && Number(o.toughness) >= 2);
  const c1 = creatures[0];
  const c2 = creatures[1];
  r = await A.act({ kind: "move", object: c1.id, to: "battlefield" });
  check(r.status === "done", `${c1.name} hand -> battlefield`, r);
  r = await A.act({ kind: "move", object: c2.id, to: "battlefield", tapped: true });
  check(r.status === "done", `${c2.name} hand -> battlefield tapped`, r);
  await A.waitFor(() => A.me().battlefield.some((o) => o.name === c2.name && o.tapped), 5000, "c2 tapped");
  const p1 = A.me().battlefield.find((o) => o.name === c1.name);
  const p2 = A.me().battlefield.find((o) => o.name === c2.name);
  check(p1 && !p1.tapped && p2 && p2.tapped, "creatures on the battlefield, the second tapped");
  check(p1 && p1.manual.includes("tap") && p1.manual.includes("pt") && p1.manual.includes("faceDown"), "a permanent offers tap, pt, faceDown", p1 && p1.manual);

  // --- tap and untap
  r = await A.act({ kind: "tap", object: p1.id, tapped: true });
  check(r.status === "done", "tap", r);
  await A.waitFor(() => find(A.state, p1.id)?.tapped === true, 5000, "tapped");
  await B.waitFor(() => find(B.state, p1.id)?.tapped === true, 5000, "tapped seen");
  check(find(B.state, p1.id)?.tapped === true, "the other player sees it tapped");
  r = await A.act({ kind: "tap", object: p1.id, tapped: false });
  check(r.status === "done", "untap", r);
  r = await A.act({ kind: "tap", object: p1.id, tapped: false });
  check(r.status === "refused", "untap again is refused (it is not tapped)", r);

  // --- counters: add, read, remove
  const k0 = p1.counters?.["+1/+1"] || 0; // some creatures enter with counters
  r = await A.act({ kind: "counters", object: p1.id, counter: "+1/+1", delta: 2 });
  check(r.status === "done", "two +1/+1 counters", r);
  await A.waitFor(() => find(A.state, p1.id)?.counters?.["+1/+1"] === k0 + 2 && Number(find(A.state, p1.id).power) === Number(p1.power) + 2, 5000, "counters");
  const withCounters = find(A.state, p1.id);
  check(withCounters?.counters?.["+1/+1"] === k0 + 2 && Number(withCounters.power) === Number(p1.power) + 2, "counters shown and power raised", withCounters?.counters);
  r = await A.act({ kind: "counters", object: p1.id, counter: "charge", delta: 3 });
  check(r.status === "done", "a counter of any name (charge)", r);
  r = await A.act({ kind: "counters", object: p1.id, counter: "+1/+1", delta: -(k0 + 2) });
  check(r.status === "done", "remove the +1/+1 counters", r);
  await A.waitFor(() => !find(A.state, p1.id)?.counters?.["+1/+1"], 5000, "counters gone");
  check(!find(A.state, p1.id)?.counters?.["+1/+1"], "all +1/+1 counters removed");
  const printed = Number(p1.power) - k0;

  // --- power and toughness: add, then set toughness 0 -> state-based action puts it into the graveyard
  r = await A.act({ kind: "pt", object: p1.id, mode: "add", power: 3, toughness: 0 });
  check(r.status === "done", "+3/+0", r);
  await A.waitFor(() => Number(find(A.state, p1.id)?.power) === printed + 3, 5000, "boost");
  check(Number(find(A.state, p1.id)?.power) === printed + 3, "power raised by 3");
  r = await A.act({ kind: "pt", object: p1.id, mode: "reset" });
  check(r.status === "done", "reset", r);
  await A.waitFor(() => Number(find(A.state, p1.id)?.power) === printed, 5000, "reset");
  check(Number(find(A.state, p1.id)?.power) === printed, "power back to printed");
  r = await A.act({ kind: "pt", object: p1.id, mode: "set", power: 1, toughness: 0 });
  check(r.status === "done", "set 1/0", r);
  await A.waitFor(() => A.me().graveyard.some((o) => o.name === p1.name), 8000, "dies");
  check(A.me().graveyard.some((o) => o.name === p1.name) && !A.me().battlefield.some((o) => o.name === p1.name), "a creature set to 0 toughness dies (state-based action)");
  check(A.logs.some((l) => /sets the base power and toughness/.test(l)), "set is logged");

  // --- graveyard back to hand
  const dead = A.me().graveyard.find((o) => o.name === p1.name);
  check(dead?.manual?.includes("toHand"), "graveyard card offers toHand", dead?.manual);
  r = await A.act({ kind: "move", object: dead.id, to: "hand" });
  check(r.status === "done", "graveyard -> hand", r);
  await A.waitFor(() => A.me().hand.some((o) => o.name === p1.name), 5000, "back in hand");
  check(A.me().hand.some((o) => o.name === p1.name), "back in hand");
  await A.waitFor(() => A.logs.some((l) => / from graveyard to its owner's hand \(manual\)/.test(l)), 3000, "graveyard log");
  check(A.logs.some((l) => new RegExp(`moves ${p1.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} from graveyard to its owner's hand \\(manual\\)`).test(l)), "log: moves X from graveyard to its owner's hand (manual)", A.logs.slice(-4));

  // --- hand to library top: hidden in the log
  const lib0 = A.me().libraryCount;
  const toTop = A.me().hand.find((o) => o.name !== "Forest");
  r = await A.act({ kind: "move", object: toTop.id, to: "libraryTop" });
  check(r.status === "done", "hand -> library top", r);
  await A.waitFor(() => A.me().libraryCount === lib0 + 1, 5000, "library +1");
  check(A.me().libraryCount === lib0 + 1, "library count +1");
  check(B.logs.some((l) => /moves a card from hand to the top of its owner's library/.test(l)) && !B.logs.some((l) => l.includes(toTop.name + " from hand")), "the other player's log does not name the hidden card");

  // --- tokens: XMage's own, made by hand, copies
  r = await A.act({ kind: "token", name: "Treasure" });
  check(r.status === "done", "Treasure token", r);
  r = await A.act({ kind: "token", name: "Spirit", power: 1, toughness: 1, colors: "W", types: "Creature - Spirit", count: 2 });
  check(r.status === "done", "two custom 1/1 white Spirits", r);
  r = await A.act({ kind: "token", copyOf: p2.id });
  check(r.status === "done", `token copy of ${p2.name}`, r);
  await A.waitFor(() => A.me().battlefield.filter((o) => o.kind === "token").length >= 4, 6000, "tokens");
  const tokens = A.me().battlefield.filter((o) => o.kind === "token");
  check(tokens.some((o) => /Treasure/.test(o.name)), "a Treasure is on the battlefield", tokens.map((o) => o.name));
  check(tokens.filter((o) => o.name === "Spirit" && o.power === "1" && o.toughness === "1").length === 2, "two Spirit 1/1 tokens", tokens.map((o) => `${o.name} ${o.power}/${o.toughness}`));
  check(tokens.some((o) => o.name === p2.name), "a token copy with the copied name");

  // --- life and counters on players; approval in relaxed
  const myLife = A.me().life;
  r = await A.act({ kind: "life", seat: A.seat, delta: 5 });
  check(r.status === "done", "own life +5", r);
  await A.waitFor(() => A.me().life === myLife + 5, 5000, "life");
  check(A.me().life === myLife + 5, `own life ${myLife} -> ${A.me().life}`);
  const herLife = A.other().life;
  B.approve = true;
  r = await A.act({ kind: "life", seat: B.seat, delta: -3 });
  if (EXPECT === "relaxed") {
    check(B.approvals.length === 1 && /Rodrigo asks to take 3 from Ana's life/.test(B.approvals[0].text), "relaxed: Ana is asked first", B.approvals[0]?.text);
  } else {
    check(B.approvals.length === 0, "free: nobody is asked");
  }
  check(r.status === "done", "opponent life -3 done", r);
  await A.waitFor(() => A.other().life === herLife - 3, 5000, "her life");
  await B.waitFor(() => B.me().life === herLife - 3, 5000, "her life seen");
  check(A.other().life === herLife - 3 && B.me().life === herLife - 3, `her life ${herLife} -> ${B.me().life}`);
  await B.waitFor(() => B.logs.some((l) => /Ana's life from \d+ to \d+ \(manual\)/.test(l)), 3000, "life log");
  await sleep(300);
  check(B.logs.filter((l) => /Ana's life from \d+ to \d+ \(manual\)/.test(l)).length === 1, "one log line for the life change", B.logs.slice(-3));
  check(!B.logs.some((l) => /loses 3 life/.test(l)), "no engine line 'Ana loses 3 life' (nor a source named for it)", B.logs.filter((l) => /loses/.test(l)));
  if (EXPECT === "relaxed") {
    B.approve = false;
    r = await A.act({ kind: "life", seat: B.seat, delta: -10 });
    check(r.status === "denied" && /Ana did not allow it/.test(r.message), "relaxed: a refused approval is denied", r);
    check(B.me().life === herLife - 3, "life unchanged after the refusal");
    B.approve = true;
    // After a refusal a player may not ask the others again for 20 s (protocol.md, manual approvals).
    r = await A.act({ kind: "life", seat: B.seat, delta: -1 });
    check(r.status === "refused" && /20 s/.test(r.message || ""), "relaxed: asking again right after a refusal is refused for 20 s", r);
    await sleep(20500);
  }
  r = await A.act({ kind: "counters", seat: A.seat, counter: "poison", delta: 2 });
  check(r.status === "done", "two poison counters on myself", r);
  await A.waitFor(() => A.me().counters.poison === 2, 5000, "poison");
  await B.waitFor(() => B.other().counters.poison === 2, 5000, "poison seen");
  check(A.me().counters.poison === 2 && B.other().counters.poison === 2, "poison 2 seen by both", A.me().counters);

  // --- face down and up: hidden from the other player
  const p2now = A.me().battlefield.find((o) => o.id === p2.id);
  r = await A.act({ kind: "face", object: p2now.id, down: true });
  check(r.status === "done", "turn face down", r);
  // A face-down card it may not look at reaches the other player under an id of its own (protocol.md "Face-down ids").
  const downForB = () => B.other().battlefield.find((o) => o.faceDown);
  await B.waitFor(() => !!downForB(), 5000, "face down seen");
  const seenByB = downForB();
  check(seenByB && seenByB.id !== p2.id && !find(B.state, p2.id), "the other player holds its own id for the face-down card, not the engine's", seenByB && [seenByB.id, p2.id]);
  check(seenByB?.faceDown === true && seenByB.name === "" && seenByB.image === null, "the other player sees a nameless face-down card", seenByB && { name: seenByB.name, faceDown: seenByB.faceDown });
  const mine = find(A.state, p2.id);
  check(mine?.faceDown === true && Number(mine.power) === 2 + (mine.counters?.["+1/+1"] || 0), "its controller sees a 2/2 face-down (plus its counters) and what it is", mine && [mine.name, mine.power, mine.counters]);
  check(seenByB && seenByB.manual.length === 2 && seenByB.manual.includes("counters") && /^(un)?tap$/.test(seenByB.manual[0]) && !seenByB.manual.includes("toHand"), "the other player may only tap it or add counters", seenByB?.manual);
  r = await B.act({ kind: "move", object: seenByB.id, to: "hand" });
  check(r.status === "refused", "the other player cannot move a hidden face-down card", r);
  r = await A.act({ kind: "face", object: p2.id, down: false });
  check(r.status === "done", "turn face up", r);
  await B.waitFor(() => find(B.state, p2.id)?.faceDown === false, 5000, "face up seen");
  check(find(B.state, p2.id)?.name === p2.name, "face up again for both");

  // --- transform (Kessig Prowler) when one was drawn or milled
  r = await A.act({ kind: "mill", count: 20 });
  check(r.status === "done", "mill 20", r);
  await A.waitFor(() => A.me().graveyard.length >= 20, 5000, "milled");
  for (let more = 0; more < 2 && ![...A.me().hand, ...A.me().graveyard].some((o) => o.name === "Kessig Prowler"); more++) {
    const g = A.me().graveyard.length;
    await A.act({ kind: "mill", count: 20 }); // look further for the double-faced card (the library keeps a dozen)
    await A.waitFor(() => A.me().graveyard.length >= g + 20, 5000, "milled more");
  }
  const prowler = [...A.me().hand, ...A.me().graveyard].find((o) => o.name === "Kessig Prowler");
  if (prowler) {
    r = await A.act({ kind: "move", object: prowler.id, to: "battlefield" });
    check(r.status === "done", "Kessig Prowler to the battlefield", r);
    await A.waitFor(() => A.me().battlefield.some((o) => o.name === "Kessig Prowler"), 5000, "prowler");
    const kp = A.me().battlefield.find((o) => o.name === "Kessig Prowler");
    check(kp?.manual?.includes("transform"), "a transforming card offers transform", kp?.manual);
    r = await A.act({ kind: "transform", object: kp.id });
    check(r.status === "done", "transform", r);
    await A.waitFor(() => find(A.state, kp.id)?.name === "Sinuous Predator", 5000, "transformed");
    await B.waitFor(() => find(B.state, kp.id)?.name === "Sinuous Predator", 5000, "transform seen");
    check(find(B.state, kp.id)?.name === "Sinuous Predator", "both see Sinuous Predator");
  } else {
    say("SKIP transform: no Kessig Prowler among the cards seen");
  }
  check(!A.me().battlefield.find((o) => o.id === p2.id)?.manual?.includes("transform"), "a plain creature does not offer transform");

  // --- control: give a creature to the other player (relaxed asks her)
  const before = B.approvals.length;
  r = await A.act({ kind: "control", object: p2.id, to: B.seat });
  check(r.status === "done", "give control", r);
  if (EXPECT === "relaxed") check(B.approvals.length === before + 1, "the receiver was asked");
  await B.waitFor(() => B.me().battlefield.some((o) => o.id === p2.id), 5000, "controlled");
  check(find(B.state, p2.id)?.controller === B.seat && find(B.state, p2.id)?.owner === A.seat, "now controlled by seat 1, still owned by seat 0", find(B.state, p2.id) && [find(B.state, p2.id).owner, find(B.state, p2.id).controller]);

  // --- the queued path: seat 1 acts while seat 0 holds priority
  const herLife2 = B.me().life;
  const id = "queued1";
  B.send({ t: "manual", id, action: { kind: "life", seat: B.seat, delta: 1 } });
  await B.waitFor(() => B.manual.get(id), 5000, "queued status");
  check(B.manual.get(id)?.status === "queued", "an action outside one's priority is queued", B.manual.get(id));

  // --- hidden information and nonsense
  r = await A.act({ kind: "move", object: "00000000-0000-0000-0000-000000000000", to: "hand" });
  check(r.status === "refused", "an unknown id is refused", r);
  r = await A.act({ kind: "move", object: A.me().hand[0].id, to: "stack" });
  check(r.status === "refused", "an unknown zone is refused", r);
  r = await A.act({ kind: "counters", object: A.me().battlefield[0].id, counter: "<script>", delta: 1 });
  check(r.status === "refused", "a counter name with markup is refused", r);
  r = await A.act({ kind: "draw", count: 500 });
  check(r.status === "refused", "draw 500 is refused", r);

  // --- the rest: reveal, untap all, shuffle, dice, coin
  const rev = A.me().hand[0];
  r = await A.act({ kind: "reveal", object: rev.id });
  check(r.status === "done", "reveal", r);
  await B.waitFor(() => B.logs.some((l) => l.includes("reveals " + rev.name)), 5000, "reveal log");
  check(B.logs.some((l) => l.includes("reveals " + rev.name)), "the other player reads the revealed name");
  r = await A.act({ kind: "tap", object: A.me().battlefield.find((o) => o.name === "Forest").id, tapped: true });
  r = await A.act({ kind: "untapAll" });
  check(r.status === "done" && A.me().battlefield.every((o) => !o.tapped || o.kind === "token"), "untap all", r);
  r = await A.act({ kind: "scry", count: 2 });
  check(r.status === "done" && B.logs.concat(A.logs).some((l) => /scr(y|ies)/i.test(l)), "scry 2 (answered through the usual prompts)", r);
  const g0 = A.me().graveyard.length + A.me().libraryCount;
  r = await A.act({ kind: "surveil", count: 1 });
  check(r.status === "done", "surveil 1", r);
  r = await A.act({ kind: "shuffle" });
  check(r.status === "done", "shuffle", r);
  r = await A.act({ kind: "roll", sides: 20, count: 2 });
  check(r.status === "done", "roll 2d20", r);
  r = await A.act({ kind: "coin" });
  check(r.status === "done", "coin", r);
  await B.waitFor(() => B.logs.some((l) => /flips a coin: (heads|tails) \(manual\)/.test(l)), 3000, "coin log");
  check(B.logs.some((l) => /rolls 2d20: \d+, \d+ \(manual\)/.test(l)) && B.logs.some((l) => /flips a coin: (heads|tails) \(manual\)/.test(l)), "dice and coin in everyone's log");

  // --- the engine goes on: priority, the stack, combat, turns
  const turn0 = A.state.turn;
  A.play = true; // from here seat 0 plays: casts a creature in its main phase, attacks with everything
  A.cast = null;
  // Seat 1 gets priority while seat 0's spell is on the stack (XMage passes for the caster): it acts by hand then.
  B.stackProbe = () => A.cast?.name;
  B.send({ t: "flow", hold: true }); // Hold: otherwise the bridge passes for her, she has nothing to cast in answer
  if (A.prompt?.kind === "priority") A.auto(A.prompt);
  await B.waitFor(() => B.manual.get(id)?.status === "done", 30000, "queued action done");
  check(B.manual.get(id)?.status === "done", "the queued action ran at seat 1's priority", B.manual.get(id));
  await B.waitFor(() => B.me().life === herLife2 + 1, 5000, "queued life");
  check(B.me().life === herLife2 + 1, `queued life change applied (${herLife2} -> ${B.me().life})`);
  const castDone = await A.waitFor(() => A.cast && A.me().battlefield.some((o) => o.id === A.cast.id) && A.state.stack.length === 0, 120000, "a normal cast");
  check(castDone, `a spell cast the normal way goes on the stack and resolves (${A.cast?.name})`);
  check(A.sawOnStack === A.cast?.id, "the spell was seen on the stack");
  check(B.manual.get("onstack")?.status === "done" && B.lifeBeforeStackManual !== undefined, "a manual action while a spell is on the stack is done, and the spell still resolves after", B.manual.get("onstack"));
  const attacked = await A.waitFor(() => A.attacked && B.me().life < A.lifeAtAttack, 120000, "combat damage");
  check(attacked, `combat still deals damage (Ana ${A.lifeAtAttack} -> ${B.me().life})`);
  await A.waitFor(() => A.state.turn >= turn0 + 2, 120000, "two more turns");
  check(A.state.turn >= turn0 + 2, `the game went on: turn ${turn0} -> ${A.state.turn}`);
  check(A.errors.filter((e) => e.code === "engine_error").length === 0 && B.errors.filter((e) => e.code === "engine_error").length === 0, "no engine errors", [...A.errors, ...B.errors].slice(0, 3));
  return finish(A, B);
}

function finish(A, B) {
  say(`done: ${passes} passed, ${failures} failed`);
  if (process.env.QA_LOGS) import("node:fs").then((fs) => fs.writeFileSync(process.env.QA_LOGS, B.logs.join("\n") + "\n")); // Ana's log, to read
  try {
    A.send({ t: "concede" });
  } catch {}
  setTimeout(() => process.exit(failures ? 1 : 0), 500);
}

main().catch((e) => {
  console.error(e);
  process.exit(2);
});
