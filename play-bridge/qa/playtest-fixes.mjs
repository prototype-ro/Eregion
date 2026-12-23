// QA for the playtest fixes of 2026-12-15, against a dev-mode bridge and a real XMage server.
//
//   BRIDGE_DEV_DECKS=<dir> BRIDGE_PORT=8799 ... Main --dev        (the bridge under test)
//   QA_BRIDGE=ws://127.0.0.1:8799 QA_DEV_DECKS=<same dir> node qa/playtest-fixes.mjs
//
// Two scripted browsers play one freeform game with the same small deck (the same commander on
// both seats, seat 0's with custom art) and check:
//   1. with Hold on (protocol.md "Hidden steps"; the script turns it on again whenever the bridge turns it off)
//      priority is offered in every step that has it, on both players' turns, and the long
//      passes (stackEmpty, endOfTurn, myTurn) still end where they should;
//   3. a commander cast again from the command zone is a commander with its picture on the
//      stack, for both viewers, while both seats own a card of that name;
//   4. "pay automatically" spends mana floating in the pool (the reported case: Pay {1} left,
//      nothing to tap, {C} in the pool), and spends it before tapping anything;
//   and that an ability on the stack is named after its source.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const BRIDGE = process.env.QA_BRIDGE || "ws://127.0.0.1:8799";
const DECKS = process.env.QA_DEV_DECKS;
if (!DECKS) {
  console.error("QA_DEV_DECKS must name the bridge's BRIDGE_DEV_DECKS folder");
  process.exit(2);
}
const CODE = "fix" + Date.now().toString(36);
const COMMANDER = "Isamaru, Hound of Konda";
const SPELL = "Squire";
const MAX_MS = Number(process.env.QA_MAX_MS || 420000);
const T0 = Date.now();
const say = (who, text) => console.log(`${String(Date.now() - T0).padStart(6)}ms ${who} ${text}`);

// ---------------------------------------------------------------- the lobby file
const scry = (set, n) => `https://api.scryfall.com/cards/${set}/${n}?format=image`;
function deck(seat) {
  const card = (name, quantity, board, image) => ({ name, setCode: "", collectorNumber: "", quantity, board, image });
  const plain = (name) => ({ normal: `https://example.invalid/${encodeURIComponent(name)}.jpg`, artCrop: null, back: null, custom: false });
  const commanderArt = seat === 0
    ? { normal: "/custom-art/seat0-isamaru.png", artCrop: "/custom-art/seat0-isamaru-crop.png", back: null, custom: true }
    : plain(COMMANDER + "-seat1");
  return {
    seat, deckId: "qa-" + seat, deckName: "QA fixes " + seat, sleeve: null, playmat: null,
    cards: [
      card(COMMANDER, 1, "commander", commanderArt),
      card("Plains", 36, "main", plain("Plains")),
      card("Sol Ring", 25, "main", plain("Sol Ring")),
      card(SPELL, 30, "main", plain(SPELL)),
      card("Mishra's Factory", 8, "main", plain("Mishra's Factory")),
    ],
  };
}
mkdirSync(DECKS, { recursive: true });
writeFileSync(join(DECKS, `dev-${CODE}.json`), JSON.stringify({
  code: "dev-" + CODE, name: "QA fixes", format: "freeform",
  seats: [{ seat: 0, userId: null, displayName: "Ana" }, { seat: 1, userId: null, displayName: "Bo" }],
  decks: [deck(0), deck(1)],
}));
void scry;

// ---------------------------------------------------------------- results
const results = [];
const check = (name, ok, detail = "") => {
  results.push({ name, ok });
  say(ok ? "PASS" : "FAIL", `${name}${detail ? " : " + detail : ""}`);
};
/** seat -> "own|opp" -> step -> count of priority prompts with an empty stack */
const stepsSeen = { 0: { own: {}, opp: {} }, 1: { own: {}, opp: {} } };
const errors = [];
const longPass = { stackEmpty: null, endOfTurn: null, myTurn: null };
const casts = [];          // commander casts seen on the stack: { n, viewer, isCommander, image }
const abilityNames = new Set();
const promptCounts = { 0: 0, 1: 0 };
const turnsSeen = new Set();
let mana4 = { stage: "wait" };     // the reported case
let mana4b = { stage: "wait" };    // floating mana first
let deaths = 0;
const onePicker = { tried: false, manaPrompt: false, prompts: 0 };
let done = false;
let gameOver = false;

// ---------------------------------------------------------------- a scripted browser
class Browser {
  constructor(seat, name) {
    this.seat = String(seat);
    this.name = name;
    this.state = null;
    this.prompt = null;
    this.manaPlan = [];
    this.afterMana = null;
    this.pending = null;        // a long pass being watched
    this.commanderCasts = 0;
    this.castSeen = new Set();
    this.ws = new WebSocket(`${BRIDGE}/ws?dev=${CODE}:${seat}:${name}&seats=2`);
    this.ws.addEventListener("message", (e) => this.on(JSON.parse(String(e.data))));
    this.ws.addEventListener("close", (e) => say(name, `closed ${e.code} ${e.reason}`));
  }

  send(m) {
    this.ws.send(JSON.stringify(m));
  }

  answer(answer) {
    const id = this.prompt.id;
    this.prompt = null;
    this.send({ t: "answer", id, answer });
  }

  me() {
    return this.state.seats.find((s) => s.id === this.seat);
  }

  other() {
    return this.state.seats.find((s) => s.id !== this.seat);
  }

  on(m) {
    if (m.t === "state") {
      this.state = m.state;
      this.watchStack();
    } else if (m.t === "hello" || (m.t === "flow" && m.hold === false)) {
      // Hold on, and on again when the bridge turns it off at this seat's own first main phase.
      this.send({ t: "flow", hold: true });
      // Every payment is asked: the payment cases below answer the mana prompts one by one.
      if (m.t === "hello") this.send({ t: "autoPay", on: false });
    } else if (m.t === "error") {
      errors.push({ seat: this.seat, code: m.code, message: m.message });
      say(this.name, `ERROR ${m.code}: ${m.message}`);
    } else if (m.t === "over") {
      say(this.name, `over, winners ${JSON.stringify(m.winners)}`);
      gameOver = true;
    } else if (m.t === "prompt") {
      this.prompt = m.prompt;
      if (m.prompt && !done) {
        // Like a browser: the state that belongs to a prompt arrives just before it.
        queueMicrotask(() => {
          if (this.prompt === m.prompt) {
            try {
              this.decide(m.prompt);
            } catch (e) {
              say(this.name, `script error ${e.stack}`);
            }
          }
        });
      }
    }
  }

  watchStack() {
    for (const o of this.state.stack) {
      if (o.kind === "ability") {
        abilityNames.add(o.name);
      }
      if (o.kind === "spell" && o.name === COMMANDER && !this.castSeen.has(o.id + "|" + JSON.stringify([o.isCommander, o.image]))) {
        this.castSeen.add(o.id + "|" + JSON.stringify([o.isCommander, o.image]));
        casts.push({ id: o.id, viewer: this.seat, owner: o.owner, isCommander: o.isCommander, image: o.image });
      }
    }
  }

  decide(p) {
    const st = this.state;
    switch (p.kind) {
      case "mulligan":
        return this.answer({ kind: "mulligan", keep: true });
      case "yesNo":
        if (/command/i.test(p.text)) {
          deaths++;
          say(this.name, `asked: ${p.text} -> yes`);
        }
        return this.answer({ kind: "yesNo", value: true });
      case "choice":
        say(this.name, `choice "${p.text}" ${JSON.stringify(p.options.map((o) => o.label))}`);
        if (p.options.length === 1) {
          onePicker.prompts++;
        }
        return this.answer({ kind: "choice", keys: [(p.options.find((o) => /becomes/i.test(o.label)) || p.options[0]).key] });
      case "pick": {
        const ids = [...p.objects, ...p.seats].slice(0, Math.max(p.min, 1));
        return this.answer({ kind: "pick", ids });
      }
      case "number":
        return this.answer({ kind: "number", value: p.min });
      case "order":
        return this.answer({ kind: "order", ids: p.objects });
      case "piles":
        return this.answer({ kind: "piles", pile: 0 });
      case "distribute":
        return this.answer({ kind: "distribute", amounts: {} });
      case "mana":
        return this.mana(p);
      case "attackers":
        return this.attackers(p);
      case "blockers":
        return this.blockers(p);
      case "priority":
        return this.priority(p, st);
      default:
        say(this.name, `unknown prompt kind ${p.kind}`);
    }
  }

  mana(p) {
    const pool = this.me().manaPool;
    say(this.name, `mana prompt: cost ${p.cost} payable ${p.payable.length} pool ${JSON.stringify(p.pool)} (C floating ${pool.C})`);
    const step = this.manaPlan.shift();
    if (!step) {
      return this.answer({ kind: "mana", done: true });
    }
    step(p);
  }

  attackers(p) {
    const mine = this.me().battlefield.find((o) => o.name === COMMANDER && p.canAttack.includes(o.id));
    const theirs = this.other().battlefield.find((o) => o.name === COMMANDER && !o.tapped);
    if (this.seat === "0" && mine && theirs && deaths === 0) {
      say(this.name, "attacks with the commander");
      return this.answer({ kind: "attackers", attacks: [{ attacker: mine.id, defender: this.other().id }] });
    }
    this.answer({ kind: "attackers", attacks: [] });
  }

  blockers(p) {
    const mine = this.me().battlefield.find((o) => o.name === COMMANDER && p.canBlock.includes(o.id));
    const attacker = this.other().battlefield.find((o) => o.name === COMMANDER && p.attackers.includes(o.id));
    if (mine && attacker) {
      say(this.name, "blocks the commander with the commander");
      return this.answer({ kind: "blockers", blocks: [{ blocker: mine.id, attacker: attacker.id }] });
    }
    this.answer({ kind: "blockers", blocks: [] });
  }

  priority(p, st) {
    promptCounts[this.seat]++;
    turnsSeen.add(st.turn);
    const own = st.activeSeat === this.seat;
    const stackEmpty = st.stack.length === 0;
    if (stackEmpty) {
      const bucket = stepsSeen[this.seat][own ? "own" : "opp"];
      bucket[st.step] = (bucket[st.step] || 0) + 1;
    }
    // a long pass sent earlier ends here
    if (this.pending) {
      const w = this.pending;
      this.pending = null;
      longPass[w.until] = { from: w, to: { turn: st.turn, step: st.step, active: st.activeSeat, stack: st.stack.length } };
      say(this.name, `long pass ${w.until} from turn ${w.turn} ${w.step} ended at turn ${st.turn} ${st.step} (active ${st.activeSeat}, stack ${st.stack.length})`);
    }
    if (this.afterMana) {
      const f = this.afterMana;
      this.afterMana = null;
      f(p, st);
      if (!this.prompt) {
        return;         // the callback answered
      }
    }
    const me = this.me();
    const untapped = (name) => me.battlefield.filter((o) => o.name === name && !o.tapped);
    const inHand = (name) => (me.hand || []).filter((o) => o.name === name && o.canAct);

    // ---- seat 1 tries the long passes, one each, from turn 3 on
    if (this.seat === "1" && st.turn >= 3) {
      if (!stackEmpty && !longPass.stackEmpty) {
        return this.long("stackEmpty", st);
      }
      if (stackEmpty && !own && st.step === "Upkeep" && !longPass.endOfTurn && st.turn >= 5) {
        return this.long("endOfTurn", st);
      }
      if (stackEmpty && !own && st.step === "Upkeep" && longPass.endOfTurn && !longPass.myTurn) {
        return this.long("myTurn", st);
      }
    }

    if (own && stackEmpty && st.phase === "main1") {
      // Seat 0 stays on two Plains until the reported payment case was played: it needs "nothing left to tap".
      const holding = this.seat === "0" && mana4.stage === "wait" && st.turn < 16;
      const plainsOut = me.battlefield.filter((o) => o.name === "Plains").length;
      const land = (me.hand || []).find((o) => o.canAct && /Land/.test(o.typeLine)
        && (holding ? o.name === "Plains" && plainsOut < 2 : o.name === "Plains" || plainsOut >= 2));
      if (land) {
        return this.answer({ kind: "act", object: land.id });
      }
      if (this.seat === "0") {
        if (inHand("Sol Ring").length && me.battlefield.filter((o) => o.name === "Sol Ring").length === 0 && untapped("Plains").length >= 1) {
          return this.answer({ kind: "act", object: inHand("Sol Ring")[0].id });
        }
        const ring = untapped("Sol Ring")[0];
        const plains = untapped("Plains");
        const spells = inHand(SPELL);
        const otherSources = me.battlefield.filter((o) => !o.tapped && o.id !== (ring && ring.id) && o.name !== "Plains"
          && (o.name === "Sol Ring" || /Land/.test(o.typeLine))).length;
        if (mana4.stage === "wait" && ring && plains.length === 2 && otherSources === 0 && spells.length >= 2) {
          return this.reportedCase(ring, plains, spells);
        }
        if (mana4.stage === "done" && mana4b.stage === "wait" && ring && plains.length >= 2 && spells.length >= 2) {
          return this.floatingFirst(ring, plains, spells);
        }
        // an ability on the stack, to read its name
        const factory = me.battlefield.find((o) => o.name === "Mishra's Factory" && o.canAct && !o.tapped);
        if (factory && mana4.stage === "done" && plains.length >= 2 && !this.triedFactory) {
          this.triedFactory = true;
          say(this.name, "activates Mishra's Factory, paying with the Factory itself");
          this.manaPlan = [(q) => this.answer(q.payable.includes(factory.id) ? { kind: "mana", source: factory.id } : { kind: "mana", done: true })];
          this.afterMana = () => {
            // Tapped now: only its "{1}: becomes a creature" ability is left, a picker with one entry before the fix.
            const again = this.me().battlefield.find((o) => o.id === factory.id);
            if (!again || !again.tapped || !again.canAct) {
              onePicker.note = `factory tapped ${again && again.tapped} canAct ${again && again.canAct}`;
              return;
            }
            onePicker.tried = true;
            say(this.name, "activates the tapped Mishra's Factory again (one playable ability)");
            this.manaPlan = [(q) => {
              onePicker.manaPrompt = true;
              this.answer({ kind: "mana", done: true });
            }];
            this.answer({ kind: "act", object: factory.id });
          };
          return this.answer({ kind: "act", object: factory.id });
        }
      }
      const commander = me.command.find((o) => o.name === COMMANDER && o.canAct);
      const ready = this.seat === "1" || mana4.stage === "done" || st.turn >= 12;
      if (commander && ready) {
        this.commanderCasts++;
        say(this.name, `casts the commander (cast ${this.commanderCasts}), cost ${commander.manaCost}`);
        return this.answer({ kind: "act", object: commander.id });
      }
    }
    this.answer({ kind: "pass" });
  }

  long(until, st) {
    this.pending = { until, turn: st.turn, step: st.step, active: st.activeSeat, stack: st.stack.length };
    say(this.name, `passes until ${until} at turn ${st.turn} ${st.step} (stack ${st.stack.length})`);
    this.answer({ kind: "pass", until });
  }

  /** Defect 4 as reported: Sol Ring pays {1} of the first spell and leaves {C}; the second spell's {1} has nothing to tap. */
  reportedCase(ring, plains, spells) {
    mana4.stage = "first";
    say(this.name, "defect 4: first spell, Sol Ring then a Plains");
    this.manaPlan = [
      () => this.answer({ kind: "mana", source: ring.id }),
      () => this.answer({ kind: "mana", source: plains[0].id }),
    ];
    const turn = this.state.turn;
    const next = (p, st) => {
      // The first spell resolves (the other seat passes); mana floats until the phase ends, so
      // {C} is still there when the second spell is cast in the same main phase.
      const c = this.me().manaPool.C;
      say(this.name, `defect 4: priority back, stack ${st.stack.length}, ${st.step}, C floating ${c}`);
      if (st.stack.length > 0 && st.turn === turn) {
        this.afterMana = next;
        return this.answer({ kind: "pass" });
      }
      mana4.floating = c;
      const second = (this.me().hand || []).find((o) => o.name === SPELL && o.canAct);
      if (!second || c < 1 || st.phase !== "main1" || st.turn !== turn) {
        mana4.stage = "wait";
        mana4.note = "no floating C or no second spell";
        return;
      }
      mana4.stage = "second";
      this.manaPlan = [
        () => this.answer({ kind: "mana", source: plains[1].id }),
        (q) => {
          mana4.atDone = { cost: q.cost, payable: q.payable.length, pool: q.pool };
          mana4.errorsBefore = errors.length;
          say(this.name, `defect 4: answering "pay automatically" at cost ${q.cost}, payable ${q.payable.length}, pool ${JSON.stringify(q.pool)}`);
          this.answer({ kind: "mana", done: true });
        },
      ];
      this.afterMana = (p2, st2) => {
        mana4.stage = "done";
        mana4.after = { stack: st2.stack.length, c: this.me().manaPool.C, newErrors: errors.slice(mana4.errorsBefore) };
        say(this.name, `defect 4: after "pay automatically": stack ${st2.stack.length}, C floating ${mana4.after.c}, errors ${JSON.stringify(mana4.after.newErrors)}`);
      };
      this.answer({ kind: "act", object: second.id });
    };
    this.afterMana = next;
    this.answer({ kind: "act", object: spells[0].id });
  }

  /** Floating mana first: {C} floats, the next spell is answered with "pay automatically" at once. */
  floatingFirst(ring, plains, spells) {
    mana4b.stage = "first";
    say(this.name, "floating first: first spell, Sol Ring then a Plains");
    this.manaPlan = [
      () => this.answer({ kind: "mana", source: ring.id }),
      () => this.answer({ kind: "mana", source: plains[0].id }),
    ];
    const turn = this.state.turn;
    const next = (p, st) => {
      const c = this.me().manaPool.C;
      if (st.stack.length > 0 && st.turn === turn) {
        this.afterMana = next;
        return this.answer({ kind: "pass" });
      }
      const second = (this.me().hand || []).find((o) => o.name === SPELL && o.canAct);
      if (!second || c < 1 || st.phase !== "main1" || st.turn !== turn) {
        mana4b.stage = "wait";
        return;
      }
      mana4b.stage = "second";
      mana4b.untappedBefore = this.me().battlefield.filter((o) => !o.tapped && /Land/.test(o.typeLine)).length;
      mana4b.errorsBefore = errors.length;
      this.manaPlan = [
        (q) => {
          say(this.name, `floating first: "pay automatically" at cost ${q.cost}, payable ${q.payable.length}, pool ${JSON.stringify(q.pool)}`);
          this.answer({ kind: "mana", done: true });
        },
      ];
      this.afterMana = (p2, st2) => {
        mana4b.stage = "done";
        mana4b.after = {
          stack: st2.stack.length, c: this.me().manaPool.C,
          untapped: this.me().battlefield.filter((o) => !o.tapped && /Land/.test(o.typeLine)).length,
          newErrors: errors.slice(mana4b.errorsBefore),
        };
        say(this.name, `floating first: after: stack ${st2.stack.length}, C ${mana4b.after.c}, untapped lands ${mana4b.untappedBefore} -> ${mana4b.after.untapped}`);
      };
      this.answer({ kind: "act", object: second.id });
    };
    this.afterMana = next;
    this.answer({ kind: "act", object: spells[0].id });
  }
}

// A callback that answers inside priority() leaves this.prompt null; the trailing pass must then not be sent.
const plainAnswer = Browser.prototype.answer;
Browser.prototype.answer = function (answer) {
  if (!this.prompt) {
    return;
  }
  plainAnswer.call(this, answer);
};

const a = new Browser(0, "Ana");
const b = new Browser(1, "Bo");

function finished() {
  const recasts = [a, b].every((x) => x.commanderCasts >= 2);
  return recasts && mana4.stage === "done" && mana4b.stage === "done" && abilityNames.size > 0 && onePicker.tried && longPass.stackEmpty && longPass.endOfTurn && longPass.myTurn
    && casts.filter((c) => c.viewer === "0").length >= 4;
}

const timer = setInterval(() => {
  if (!done && (finished() || gameOver || Date.now() - T0 > MAX_MS)) {
    done = true;
    clearInterval(timer);
    setTimeout(report, 1500);
  }
}, 500);

function report() {
  console.log("\n================ results ================");
  console.log("priority prompts with an empty stack, per seat, own and other player's turn:");
  console.log(JSON.stringify(stepsSeen, null, 1));
  console.log(`turns played ${Math.max(...turnsSeen)}; priority prompts per seat ${JSON.stringify(promptCounts)}`);
  const need = ["Upkeep", "Draw", "Precombat Main", "Begin Combat", "Declare Attackers", "End Combat", "Postcombat Main", "End Turn"];
  for (const seat of ["0", "1"]) {
    for (const whose of ["own", "opp"]) {
      const seen = Object.keys(stepsSeen[seat][whose]);
      const missing = need.filter((n) => !seen.includes(n));
      check(`1: seat ${seat} is asked in every step of ${whose === "own" ? "its own" : "the other player's"} turn`, missing.length === 0,
        missing.length ? "missing " + missing.join(", ") + "; seen " + seen.join(", ") : seen.join(", "));
    }
  }
  const lp = longPass;
  // With Hold on a seat is asked at every priority, so "OK to all" ends at the very next one, in the same turn.
  // Without Hold it is checked in qa/flow-live.mjs (oktoall).
  check("1: with Hold on, pass until stackEmpty is asked again at the next priority of the same turn", !!lp.stackEmpty
    && lp.stackEmpty.to.turn === lp.stackEmpty.from.turn, JSON.stringify(lp.stackEmpty));
  check("1: pass until endOfTurn ends in a later turn (or at something on the stack)", !!lp.endOfTurn
    && (lp.endOfTurn.to.turn > lp.endOfTurn.from.turn || lp.endOfTurn.to.stack > 0), JSON.stringify(lp.endOfTurn));
  // XMage stops any long pass at declare attackers when the passer is attacked and has a creature to block with.
  check("1: pass until myTurn ends in the passer's own turn (or when it is attacked)", !!lp.myTurn
    && (lp.myTurn.to.active === "1" || lp.myTurn.to.step === "Declare Attackers"), JSON.stringify(lp.myTurn));

  console.log("commander on the stack, as each viewer saw it:");
  const spellIds = [...new Set(casts.map((c) => c.id))];
  for (const c of casts) {
    console.log(` spell ${c.id.slice(0, 8)} viewer ${c.viewer} owner ${c.owner} isCommander ${c.isCommander} image ${c.image ? c.image.setCode + " " + c.image.normal : null}`);
  }
  check("3: the commander was cast at least four times (twice per seat)", spellIds.length >= 4, `${spellIds.length} spells`);
  for (const id of spellIds) {
    const last = {};
    for (const c of casts.filter((x) => x.id === id)) {
      last[c.viewer] = c;         // the last picture each viewer had of this spell
    }
    for (const viewer of ["0", "1"]) {
      const c = last[viewer];
      const wantCustom = c && c.owner === "0";
      const ok = !!c && c.isCommander === true && !!c.image
        && (wantCustom ? c.image.setCode === "custom" && c.image.normal === "/custom-art/seat0-isamaru.png"
          : /seat1/.test(c.image.normal));
      check(`3: spell ${id.slice(0, 8)} for viewer ${viewer}: commander, with its owner's picture`, ok, c ? `owner ${c.owner}` : "not seen");
    }
  }

  check("4: reported case reached (Pay {1}, nothing to tap, C in the pool)", mana4.stage === "done" && !!mana4.atDone
    && mana4.atDone.payable === 0 && mana4.atDone.pool.includes("C"), JSON.stringify(mana4.atDone || mana4));
  check("4: pay automatically paid it from the pool, no error", mana4.stage === "done" && !!mana4.after && mana4.after.newErrors.length === 0
    // The caster's priority after its own spell is passed by the engine, so by the next prompt the spell has resolved.
    && mana4.after.stack <= 1 && mana4.after.c === 0, JSON.stringify(mana4.after));
  if (mana4b.stage === "done") {
    check("4: floating mana is spent before a land is tapped", mana4b.after.newErrors.length === 0 && mana4b.after.c === 0
      && mana4b.untappedBefore - mana4b.after.untapped === 1, JSON.stringify(mana4b));
  } else {
    console.log("floating-first case not reached: " + JSON.stringify(mana4b));
  }
  if (abilityNames.size) {
    check("ability on the stack is named after its source", [...abilityNames].every((n) => n !== "Ability"), [...abilityNames].join("; "));
  } else {
    console.log("no ability was seen on the stack");
  }
  if (onePicker.tried) {
    check("a picker with one ability to play is answered by the bridge", onePicker.prompts === 0 && onePicker.manaPrompt, JSON.stringify(onePicker));
  } else {
    console.log("one-entry picker case not reached: " + JSON.stringify(onePicker));
  }
  const unexpected = errors.filter((e) => e.code !== "refused" || !/did nothing/.test(e.message));
  console.log("errors seen: " + JSON.stringify(errors));
  check("no unexpected errors", unexpected.length === 0, JSON.stringify(unexpected));
  const failed = results.filter((r) => !r.ok).length;
  console.log(`\n${results.length - failed} of ${results.length} checks passed`);
  a.send({ t: "concede" });
  setTimeout(() => process.exit(failed ? 1 : 0), 2500);
}
