// Hidden information check, dev mode (no backend): seat 0 foretells a card (face-down exile) and casts a morph
// creature face down (face-down spell, then face-down permanent); the script prints what seat 1 is sent for each.
// Start the bridge with --dev and BRIDGE_DEV_DECKS=qa/facedown-decks (dev-facedown.json: two freeform
// decks: Island, Gathan Raiders, Saw It Coming against Island, Grizzly Bears).
// node qa/facedown.mjs [ws://127.0.0.1:8799]
const BASE = process.argv[2] || "ws://127.0.0.1:8799";
const T0 = Date.now();
const say = (who, text) => console.log(`${((Date.now() - T0) / 1000).toFixed(2).padStart(7)}s [${who}] ${text}`);
const SECRET_NAMES = ["Gathan Raiders", "Saw It Coming"];
const leaks = [];
const seen = { exile: new Map(), stack: new Map(), battlefield: new Map(), shown: new Map() };
const done = { foretold: 0, morphs: 0 };
let turn = 0;

function watch(viewer, zone, o) {
  if (!o.faceDown) return;
  const brief = { name: o.name, typeLine: o.typeLine, manaCost: o.manaCost, rulesText: o.rulesText.slice(0, 60), power: o.power, toughness: o.toughness, image: o.image && o.image.normal, kind: o.kind };
  const key = zone + ":" + viewer;
  if (!seen[zone].has(key)) seen[zone].set(key, brief);
  if (viewer === "1") {
    const text = JSON.stringify(o);
    // A face-down permanent or spell is a 2/2 for every viewer (protocol.md "Face down"); a face-down card in exile has none.
    const ptOk = zone === "exile" ? o.power === null : true;
    if (o.name !== "" || o.image !== null || o.typeLine !== "" || o.rulesText !== "" || o.manaCost !== "" || !ptOk) leaks.push(`${zone}: seat 1 was sent a face-down object that is not blank: ${JSON.stringify(brief)}`);
    for (const n of SECRET_NAMES) if (text.includes(n) || text.includes(n.replace(/ /g, "_"))) leaks.push(`${zone}: seat 1 was sent "${n}" for a face-down object: ${JSON.stringify(brief)}`);
  }
}

class P {
  constructor(seat) {
    this.seat = seat;
    this.ws = new WebSocket(`${BASE}/ws?dev=facedown:${seat}:${seat === 0 ? "Hider" : "Watcher"}`);
    this.ws.onmessage = (e) => this.on(JSON.parse(e.data));
    this.tried = new Set();
    this.landTurn = -1;
  }
  send(m) { this.ws.send(JSON.stringify(m)); }
  answer(p, answer) { this.send({ t: "answer", id: p.id, answer }); }
  on(m) {
    if (m.t === "state" && m.state.stage === "over") return; // XMage shows face-down cards to all once the game has ended
    if (m.t === "state") {
      this.state = m.state;
      turn = Math.max(turn, m.state.turn);
      const you = String(this.seat);
      for (const s of m.state.seats) {
        for (const o of s.exile) watch(you, "exile", o);
        for (const o of s.battlefield) watch(you, "battlefield", o);
      }
      for (const o of m.state.stack) watch(you, "stack", o);
    } else if (m.t === "error") say("seat" + this.seat, "error " + JSON.stringify(m));
    else if (m.t === "prompt" && m.prompt) setTimeout(() => this.prompt(m.prompt), 30);
  }
  prompt(p) {
    for (const o of p.shown || []) watch(String(this.seat), "shown", o);
    const s = this.state;
    const me = s && s.seats.find((x) => x.id === String(this.seat));
    switch (p.kind) {
      case "mulligan": return this.answer(p, { kind: "mulligan", keep: true });
      case "pick": return this.answer(p, { kind: "pick", ids: [...p.seats, ...p.objects].slice(0, Math.max(1, p.min)) });
      case "yesNo": return this.answer(p, { kind: "yesNo", value: false });
      case "attackers": return this.answer(p, { kind: "attackers", attacks: [] });
      case "blockers": return this.answer(p, { kind: "blockers", blocks: [] });
      case "mana": return this.answer(p, { kind: "mana", done: true });
      case "choice": {
        const want = p.options.find((o) => /foretell/i.test(o.label)) || p.options.find((o) => /morph|face.?down/i.test(o.label)) || p.options[0];
        say("seat" + this.seat, `choice "${p.text.replace(/\n/g, " / ")}" options ${JSON.stringify(p.options.map((o) => o.label))} -> ${want.label}`);
        if (/foretell/i.test(want.label)) done.foretold++;
        if (/morph|face.?down/i.test(want.label)) done.morphs++;
        return this.answer(p, { kind: "choice", keys: [want.key] });
      }
      case "priority": {
        if (this.seat === 0 && s.activeSeat === "0" && s.phase.startsWith("main") && s.stack.length === 0 && me) {
          if (this.turnSeen !== s.turn) { this.turnSeen = s.turn; this.tried.clear(); }
          const lands = me.battlefield.filter((o) => o.typeLine.includes("Land")).length;
          const land = me.hand.find((o) => o.typeLine.includes("Land") && o.canAct);
          if (land && this.landTurn !== s.turn) { this.landTurn = s.turn; return this.answer(p, { kind: "act", object: land.id }); }
          const pick = me.hand.find((o) => o.canAct && !this.tried.has(o.id) && ((o.name === "Saw It Coming" && lands >= 2 && done.foretold < 2) || (o.name === "Gathan Raiders" && lands >= 3 && done.morphs < 2)));
          if (pick) { this.tried.add(pick.id); return this.answer(p, { kind: "act", object: pick.id }); }
        }
        return this.answer(p, { kind: "pass" });
      }
      default: say("seat" + this.seat, "unhandled prompt " + p.kind);
    }
  }
}

const a = new P(0);
await new Promise((r) => setTimeout(r, 800));
const b = new P(1);
const end = Date.now() + 90000;
const sawAll = () => seen.exile.has("exile:1") && seen.stack.has("stack:1") && seen.battlefield.has("battlefield:1");
while (Date.now() < end && !(turn >= 9 && sawAll())) await new Promise((r) => setTimeout(r, 300));
done.foretold = seen.exile.has("exile:1") ? 1 : 0;
done.morphs = seen.stack.has("stack:1") ? 1 : 0;
say("check", `turn ${turn}; seat 1 saw a face-down exiled card: ${!!done.foretold}, a face-down spell: ${!!done.morphs}, a face-down permanent: ${seen.battlefield.has("battlefield:1")}`);
for (const zone of Object.keys(seen)) for (const [k, v] of seen[zone]) say("check", `face-down in ${k.replace(":", " as sent to seat ")}: ${JSON.stringify(v)}`);
say("check", leaks.length ? `LEAKS ${leaks.length}: ${[...new Set(leaks)].slice(0, 6).join(" | ")}` : "no card name of a face-down object reached seat 1");
if (!done.foretold || !done.morphs) say("check", "NOT EXERCISED: " + (!done.foretold ? "foretell " : "") + (!done.morphs ? "morph" : ""));
process.exit(leaks.length || !done.foretold || !done.morphs ? 1 : 0);
