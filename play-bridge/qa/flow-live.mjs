// Hidden steps, live: real games on a dev-mode bridge (protocol.md "Hidden steps").
//
//   QA_BRIDGE=ws://127.0.0.1:8799 QA_DEV_DECKS=<the bridge's BRIDGE_DEV_DECKS> node qa/flow-live.mjs [turns] [oktoall] [hold] [combat]
//
// turns  : a turn cycle with Hold off (no prompt in the hidden steps), Attack, End turn from both main phases
// oktoall: holding priority after a spell, OK to all on a stack of two, asked again for a later spell
// hold   : Hold on (asked at the other player's end step, off at the seat's own first main), Attack with no attacker
// combat : auto pay off and on, the `combat` flow after attackers and blockers, damage among two blockers and trample
import { brief, check, debugRoom, drive, endGame, open2, report, say, sleep, verdict } from "./live-lib.mjs";

const HIDDEN = ["Untap", "Upkeep", "Draw", "Begin Combat", "Declare Attackers", "Declare Blockers", "Combat Damage", "End Combat", "End Turn", "Cleanup"];
const which = process.argv.slice(2);
const want = (name) => which.length === 0 || which.includes(name);

// ---------------------------------------------------------------- turns: a, b, c
async function turns() {
  const deck = [["Forest", 40], ["Grizzly Bears", 30]];
  const [A, B, code] = await open2("turns", [deck, deck]);
  const seats = [A, B];
  let P = null;      // the seat of turn 1
  let O = null;
  const did = {};
  const note = {};
  const handler = async (s, p, st) => {
    if (st.stage !== "playing") return;
    if (!P) {
      P = seats.find((x) => x.id === st.activeSeat);
      O = seats.find((x) => x !== P);
      say(`turns: ${P.name} (seat ${P.id}) takes turn 1`);
    }
    const own = st.activeSeat === s.id;
    if (p.kind === "attackers") {
      note["attackers" + st.turn] = { seat: s.id, canAttack: p.canAttack.length };
      if (st.turn === 3) return { kind: "attackers", attacks: [{ attacker: p.canAttack[0], defender: O.id }] };
      return;
    }
    if (p.kind !== "priority" || !own) return;
    // The first two turns: each seat puts lands and creatures out by hand and ends its turn.
    if (st.turn <= 2 && !did["setup" + s.id]) {
      did["setup" + s.id] = true;
      note["firstFlow" + s.id] = { turn: st.turn, step: st.step, flow: p.flow, creatures: s.me().battlefield.length };
      await s.drawUntil({ Forest: 4, "Grizzly Bears": 2 });
      await s.put("Forest", 4);
      await s.put("Grizzly Bears", 2);
      await sleep(200);
      note["sick" + s.id] = s.field("Grizzly Bears").map((o) => o.summoningSick);
      return { kind: "pass", until: "endOfTurn" };
    }
    if (st.turn === 3 && st.step === "Precombat Main") {
      note.t3main = { flow: p.flow, step: st.step };
      return { kind: "pass" };                                  // Attack
    }
    if (st.turn === 3) {
      note.t3after = { flow: p.flow, step: st.step, oppLife: s.other().life };
      return { kind: "pass", until: "endOfTurn" };              // End turn from the second main phase
    }
    if (st.turn === 4 || st.turn === 5) {
      note["t" + st.turn] = note["t" + st.turn] || { flow: p.flow, step: st.step, seat: s.id };
      return { kind: "pass", until: "endOfTurn" };              // End turn where Attack was offered
    }
    if (st.turn >= 6) {
      note.t6 = note.t6 || { flow: p.flow, step: st.step, seat: s.id };
      return "wait";
    }
  };
  const ok = await drive(seats, handler, () => !!note.t6, 150000);
  if (!ok || !P) {
    verdict("a", "SETUP", "turns: the game did not reach turn 6", { note, turn: A.state?.turn, step: A.state?.step, errors: [...A.errors, ...B.errors].slice(0, 3), room: await debugRoom(code) });
    endGame(seats);
    return;
  }
  const inTurn = (s, t) => s.asked.filter((x) => x.turn === t);
  const others = (s, t) => s.others.filter((x) => x.turn === t);
  // b: with nothing to attack with only End turn is offered; with an attacker, Attack leads to the attackers prompt
  check("b", note["firstFlow" + P.id].flow === "afterCombat" && note["firstFlow" + O.id].flow === "afterCombat",
    "first main phase with no creature: flow afterCombat (both seats' first turns)", { P: note["firstFlow" + P.id], O: note["firstFlow" + O.id] });
  check("b", note.t3main?.flow === "main", "turn 3, a creature can attack: flow main", note.t3main);
  check("b", note.attackers3?.seat === P.id && note.attackers3.canAttack === 2, "Attack (a plain pass) is followed by the attackers prompt", { attackers: note.attackers3, prompts: brief(others(P, 3)) });
  check("b", note.t3after?.flow === "afterCombat" && note.t3after.step === "Postcombat Main" && note.t3after.oppLife === 38,
    "after combat the seat is asked in its second main phase with flow afterCombat; the attack dealt 2", note.t3after);
  // a: a whole turn with Hold off
  for (const t of [3, 4, 5]) {
    const act = t % 2 === 1 ? P : O;
    const non = act === P ? O : P;
    const mine = inTurn(act, t);
    const hidden = mine.filter((x) => HIDDEN.includes(x.step));
    check("a", hidden.length === 0 && mine.length >= 1, `turn ${t}: the active seat is asked for priority in no hidden step`, brief(mine));
    check("a", inTurn(non, t).length === 0, `turn ${t}: the other seat gets no priority prompt at all`, brief(inTurn(non, t)) || "none");
  }
  check("a", others(O, 3).map((x) => x.kind).join() === "blockers", "turn 3: the defending seat with creatures still gets its blockers prompt, nothing else", brief(others(O, 3)));
  // c: End turn
  // (The hand drawn by hand is over seven cards: the cleanup step's discard is the one prompt that is left.)
  const rest4 = others(O, 4).filter((x) => !(x.kind === "pick" && x.step === "Cleanup"));
  check("c", note.t4?.flow === "main" && rest4.length === 0 && inTurn(O, 4).length === 1,
    "End turn where Attack was offered (turn 4): no attackers prompt, no further priority prompt in that turn", { t4: note.t4, asked: brief(inTurn(O, 4)), others: brief(others(O, 4)) });
  check("c", note.t5?.seat === P.id && note.t5.step === "Precombat Main" && note.t5.flow === "main",
    "the turn after it (5) is the other player's and asks in its first main phase: it did not run on", note.t5);
  check("c", inTurn(P, 3).length === 2 && note.t4?.seat === O.id && note.t4.step === "Precombat Main",
    "End turn from the second main phase (turn 3) ends that turn; turn 4 starts normally", { t3: brief(inTurn(P, 3)), t4: note.t4 });
  check("c", note.t6?.seat === O.id && note.t6.step === "Precombat Main" && O.asked.every((x) => x.turn !== 5),
    "End turn on turn 5 stops at turn 6's first main phase; the ender's pass never reached a later turn", { t6: note.t6 });
  const errs = [...A.errors, ...B.errors];
  check("a", errs.length === 0, "turns: no error frames", errs.slice(0, 3));
  say("turns: priority prompts " + P.name + ": " + brief(P.asked));
  say("turns: priority prompts " + O.name + ": " + brief(O.asked));
  say("turns: /debug/rooms " + JSON.stringify((await debugRoom(code))?.seats?.map((x) => ({ seat: x.seat, staleViewsDropped: x.staleViewsDropped }))));
  endGame(seats);
  await sleep(800);
}

// ---------------------------------------------------------------- hold: d, and Attack with no legal attacker (b)
async function hold() {
  // Seat 0 plays Sea Serpent (cannot attack unless the defender controls an Island); seat 1 turns Hold on.
  const [S, H, code] = await open2("hold", [[["Island", 40], ["Sea Serpent", 30]], [["Forest", 40], ["Grizzly Bears", 30]]]);
  const seats = [S, H];
  const did = {};
  const note = { heldOpp: [], heldOwn: [] };
  let holdTurn = 0;
  const handler = async (s, p, st) => {
    if (st.stage !== "playing") return;
    const own = st.activeSeat === s.id;
    if (p.kind === "attackers") {
      note.attackersAsked = { seat: s.id, turn: st.turn, canAttack: p.canAttack.length };
      return;
    }
    if (p.kind !== "priority") return;
    if (s === S && own) {
      if (!did.setupS) {
        did.setupS = st.turn;
        await s.drawUntil({ Island: 2, "Sea Serpent": 1 });
        await s.put("Island", 2);
        await s.put("Sea Serpent", 1);
        return { kind: "pass", until: "endOfTurn" };
      }
      if (st.turn === did.setupS) return { kind: "pass", until: "endOfTurn" };
      if (!did.attack && st.step === "Precombat Main") {
        did.attack = st.turn;
        const serpent = s.field("Sea Serpent")[0];
        note.serpent = { flow: p.flow, turn: st.turn, serpent: serpent && { tapped: serpent.tapped, summoningSick: serpent.summoningSick } };
        return { kind: "pass" };                                // Attack: the engine finds no legal attacker
      }
      if (did.attack === st.turn && !note.afterAttack) {
        note.afterAttack = { flow: p.flow, step: st.step, turn: st.turn };
        return { kind: "pass", until: "endOfTurn" };
      }
      return { kind: "pass", until: "endOfTurn" };
    }
    if (s === H) {
      if (own && !did.holdOn && st.step === "Precombat Main") {
        did.holdOn = true;
        holdTurn = st.turn;
        const n = s.flowFrames.length;
        s.send({ t: "flow", hold: true });
        await s.waitFor(() => s.flowFrames.length > n, 5000, "the flow answer");
        note.holdAnswer = s.flowFrames.slice(n);
        await sleep(300);
        return { kind: "pass", until: "endOfTurn" };
      }
      if (did.holdOn && !own && st.turn > holdTurn) {
        note.heldOpp.push({ turn: st.turn, step: st.step, flow: p.flow, stack: st.stack.length });
        return { kind: "pass" };
      }
      if (did.holdOn && own && st.turn > holdTurn) {
        note.heldOwn.push({ turn: st.turn, step: st.step, flow: p.flow, holdNow: s.flow });
        if (st.step === "Precombat Main") {
          note.offAt = { turn: st.turn, step: st.step, flow: p.flow, flowFrames: s.flowFrames.slice(-1) };
          did.holdDone = true;
          return { kind: "pass", until: "endOfTurn" };
        }
        return { kind: "pass" };
      }
      if (own) return { kind: "pass", until: "endOfTurn" };
    }
  };
  const ok = await drive(seats, handler, () => did.holdDone && !!note.afterAttack, 150000);
  if (!ok) {
    verdict("d", "SETUP", "hold: the game did not get through the script", { did, note, turn: S.state?.turn, step: S.state?.step, errors: [...S.errors, ...H.errors].slice(0, 3), room: await debugRoom(code) });
    endGame(seats);
    return;
  }
  check("d", note.holdAnswer?.length === 1 && note.holdAnswer[0].hold === true, "{t:'flow',hold:true} is answered with {t:'flow',hold:true}", note.holdAnswer);
  const oppTurn = note.heldOpp.length ? note.heldOpp[0].turn : 0;
  const first = note.heldOpp.filter((x) => x.turn === oppTurn);
  check("d", first.some((x) => x.step === "End Turn" && x.flow === "held"), "Hold on: asked at the other player's end step, flow held", brief(first));
  check("d", ["Upkeep", "Draw", "End Turn"].every((st) => first.some((x) => x.step === st)), "Hold on: also asked in the other player's upkeep and draw step", brief(first));
  check("d", note.heldOwn.some((x) => x.step === "Upkeep" && x.flow === "held"), "Hold on: asked in its own upkeep (before its first main phase)", brief(note.heldOwn));
  const offFrame = H.flowFrames.find((f) => f.hold === false);
  check("d", !!offFrame && offFrame.active === H.id && note.offAt && offFrame.turn === note.offAt.turn && note.offAt.flow !== "held",
    "Hold turns off at the seat's own first main phase and {t:'flow',hold:false} is sent", { offFrame, promptAtMain: note.offAt });
  const afterOff = H.asked.filter((x) => x.turn > (note.offAt?.turn || 99));
  say("hold: prompts of the holding seat after Hold went off: " + (brief(afterOff) || "none yet"));
  // b: Attack with a creature that cannot attack after all
  check("b", note.serpent?.flow === "main" && !note.attackersAsked && note.afterAttack?.flow === "afterCombat",
    "Attack with no legal attacker (Sea Serpent, no Island on the other side): nothing is asked, the next prompt is afterCombat",
    { atMain: note.serpent, attackersPrompt: note.attackersAsked || "none", next: note.afterAttack });
  const errs = [...S.errors, ...H.errors];
  check("d", errs.length === 0, "hold: no error frames", errs.slice(0, 3));
  say("hold: priority prompts of the Hold seat: " + brief(H.asked));
  say("hold: priority prompts of the other seat: " + brief(S.asked));
  endGame(seats);
  await sleep(800);
}

// ---------------------------------------------------------------- combat: e, f, g
async function combat() {
  const deck = [["Forest", 34], ["Grizzly Bears", 14], ["Craw Wurm", 8], ["Colossal Dreadmaw", 8], ["Giant Growth", 10]];
  const [X, Y, code] = await open2("combat", [deck, deck]);        // X (seat 0) attacks, Y (seat 1) blocks
  const seats = [X, Y];
  const did = {};
  const note = { pay: {}, combatX: [], combatY: [], distribute: [] };
  const handler = async (s, p, st) => {
    if (st.stage !== "playing") return;
    const own = st.activeSeat === s.id;
    if (p.kind === "mana" && s === X && note.pay.stage === "off") {
      note.pay.offPrompt = { kind: p.kind, cost: p.cost, payable: p.payable.length, text: p.text };
      return { kind: "mana", done: true };
    }
    if (p.kind === "mana" && s === X && note.pay.stage === "on") {
      note.pay.onPrompt = { kind: p.kind, cost: p.cost };       // must not happen
      return { kind: "mana", done: true };
    }
    if (p.kind === "pick" && st.step === "Cleanup") {
      // The hand drawn by hand is over seven: discard, but keep the instants the combat checks need.
      const keep = (id) => s.me().hand.find((o) => o.id === id)?.name === "Giant Growth";
      const ids = [...p.objects.filter((id) => !keep(id)), ...p.objects.filter(keep)].slice(0, p.min);
      return { kind: "pick", ids };
    }
    if (p.kind === "attackers" && s === X && did.setupY && !did.attacked) {
      did.attacked = st.turn;
      const by = (name) => s.me().battlefield.filter((o) => o.name === name && p.canAttack.includes(o.id));
      const wurm = by("Craw Wurm")[0];
      const [maw, maw2] = by("Colossal Dreadmaw");
      note.attackers = { canAttack: p.canAttack.length, wurm: !!wurm, maw: !!maw, maw2: !!maw2 };
      note.ids = { wurm: wurm?.id, maw: maw?.id, maw2: maw2?.id };
      return { kind: "attackers", attacks: [wurm, maw, maw2].filter(Boolean).map((o) => ({ attacker: o.id, defender: Y.id })) };
    }
    if (p.kind === "blockers" && s === Y && did.attacked === st.turn) {
      const bears = s.me().battlefield.filter((o) => o.name === "Grizzly Bears" && p.canBlock.includes(o.id));
      const blocks = [];
      if (note.ids.wurm && bears.length >= 2) blocks.push({ blocker: bears[0].id, attacker: note.ids.wurm }, { blocker: bears[1].id, attacker: note.ids.wurm });
      if (note.ids.maw && bears.length >= 3) blocks.push({ blocker: bears[2].id, attacker: note.ids.maw });
      if (note.ids.maw2 && bears.length >= 5) blocks.push({ blocker: bears[3].id, attacker: note.ids.maw2 }, { blocker: bears[4].id, attacker: note.ids.maw2 });
      note.blocks = { canBlock: p.canBlock.length, attackers: p.attackers.length, sent: blocks.length };
      note.lifeBefore = s.me().life;
      return { kind: "blockers", blocks };
    }
    if (p.kind === "distribute" && s === X) {
      const rec0 = {};
      const names = p.among.map((k) => (/^\d+$/.test(k) ? "seat " + k : (st.seats.flatMap((z) => z.battlefield).find((o) => o.id === k)?.name || k)));
      // The prompt's source is not the attacker; the engine's text names it ("... blocking Craw Wurm, P/T: 6/4 ...").
      const blockerRows = p.among.filter((k) => !/^\d+$/.test(k)).length;
      const src = /Colossal Dreadmaw/.test(p.text) ? "Colossal Dreadmaw x" + blockerRows : /Craw Wurm/.test(p.text) ? "Craw Wurm" : p.text;
      rec0.source = p.source;
      const rec = { ...rec0, id: p.id, source: src, text: p.text, total: p.total, totalMin: p.totalMin, min: p.min, among: names, limits: p.limits };
      const seenBefore = note.distribute.filter((d) => d.source === src).length;
      note.distribute.push(rec);
      if (seenBefore === 0 && src !== "Colossal Dreadmaw x1") {
        // A split the bridge must refuse: every row inside its limits, one short in all.
        const bad = {};
        let l = p.total - 1;
        p.among.forEach((k, i) => {
          const n = Math.min(l, p.limits ? p.limits[i].max : l);
          bad[k] = n;
          l -= n;
        });
        rec.sent = "refusable: " + JSON.stringify(Object.values(bad));
        rec.errorsBefore = s.errors.length;
        return { kind: "distribute", amounts: bad };
      }
      rec.errorBefore = s.errors.slice(-1)[0];
      if (src === "Colossal Dreadmaw x2") {
        // Trample over two blockers, as the engine's own limits allow it: lethal to the first only, the rest through.
        const some = {};
        p.among.forEach((k, i) => (some[k] = /^\d+$/.test(k) ? p.total - 2 : i === 0 ? 2 : 0));
        rec.sent = "lethal to one blocker only: " + JSON.stringify(Object.values(some));
        return { kind: "distribute", amounts: some };
      }
      const good = {};
      let left = p.total;
      p.among.forEach((k, i) => {
        const n = Math.min(left, p.limits ? p.limits[i].min : 0);
        good[k] = n;
        left -= n;
      });
      // What is left goes to the player when there is one (trample), else to the first blocker.
      const seatKey = p.among.find((k) => /^\d+$/.test(k));
      good[seatKey || p.among[0]] += left;
      rec.sent = "valid: " + JSON.stringify(Object.values(good));
      return { kind: "distribute", amounts: good };
    }
    if (p.kind !== "priority") return;
    if (p.flow === "combat") {
      (s === X ? note.combatX : note.combatY).push({ turn: st.turn, step: st.step, stack: st.stack.length, canRespond: p.canRespond });
      return { kind: "pass" };
    }
    if (p.flow === "respond") {
      note.respond = (note.respond || 0) + 1;
      return { kind: "pass" };
    }
    if (!own) return;
    if (s === X && !did.setupX) {
      did.setupX = st.turn;
      const got = await s.drawUntil({ Forest: 6, "Grizzly Bears": 2, "Craw Wurm": 1, "Colossal Dreadmaw": 2, "Giant Growth": 1 });
      note.setupX = got;
      await s.put("Forest", 6);
      // g: auto pay off, a payment is asked
      note.pay.stage = "off";
      s.send({ t: "autoPay", on: false });
      await sleep(150);
      const bear = s.hand("Grizzly Bears").find((o) => o.canAct);
      note.pay.canAct = !!bear;
      if (bear) {
        did.castOff = bear.id;
        return { kind: "act", object: bear.id };
      }
    }
    if (s === X && did.castOff && !did.castOn && st.turn === did.setupX && st.stack.length === 0) {
      note.pay.offResolved = s.field("Grizzly Bears").length;
      note.pay.stage = "on";
      s.send({ t: "autoPay", on: true });
      await sleep(150);
      const bear = s.hand("Grizzly Bears").find((o) => o.canAct);
      if (bear) {
        did.castOn = bear.id;
        note.pay.untappedBefore = s.field("Forest").filter((o) => !o.tapped).length;
        return { kind: "act", object: bear.id };
      }
    }
    if (s === X && did.castOn && !did.putX && st.turn === did.setupX && st.stack.length === 0) {
      did.putX = true;
      note.pay.onResolved = s.field("Grizzly Bears").length;
      note.pay.untappedAfter = s.field("Forest").filter((o) => !o.tapped).length;
      note.pay.stage = "done";
      await s.put("Craw Wurm", 1);
      await s.put("Colossal Dreadmaw", 2);
      return { kind: "pass", until: "endOfTurn" };
    }
    if (s === Y && !did.setupY) {
      did.setupY = st.turn;
      note.setupY = await s.drawUntil({ Forest: 6, "Grizzly Bears": 5, "Giant Growth": 1 });
      await s.put("Forest", 6);
      await s.put("Grizzly Bears", 5);
      return { kind: "pass", until: "endOfTurn" };
    }
    if (s === X && did.setupY && st.turn > did.setupY && !did.attackTurn && st.step === "Precombat Main") {
      did.attackTurn = st.turn;
      note.mainFlow = p.flow;
      return { kind: "pass" };                                  // Attack
    }
    if (s === X && did.attackTurn === st.turn && st.step === "Postcombat Main") {
      note.after = { flow: p.flow, yLife: s.other().life, yBears: s.other().battlefield.filter((o) => o.name === "Grizzly Bears").length };
      did.done = true;
      return "wait";
    }
    return { kind: "pass", until: "endOfTurn" };
  };
  const ok = await drive(seats, handler, () => !!did.done, 180000);
  // g
  if (!note.pay.canAct) {
    verdict("g", "SETUP", "auto pay: no castable Grizzly Bears", { note: note.pay, setup: note.setupX });
  } else {
    check("g", !!note.pay.offPrompt && note.pay.offResolved >= 1, "auto pay off: the payment is asked as a mana prompt (then paid with done: true)", note.pay.offPrompt || note.pay);
    check("g", note.pay.stage === "done" && !note.pay.onPrompt && note.pay.onResolved >= 2 && note.pay.untappedBefore - note.pay.untappedAfter === 2,
      "auto pay on: the same spell is paid without a mana prompt (two Forests tapped)", { onPrompt: note.pay.onPrompt || "none", untapped: [note.pay.untappedBefore, note.pay.untappedAfter], bears: note.pay.onResolved });
  }
  if (!ok) {
    verdict("e", "SETUP", "combat: the game did not get through the script", { did, attackers: note.attackers, blocks: note.blocks, combatX: note.combatX, distribute: note.distribute, turn: X.state?.turn, step: X.state?.step, xPrompt: X.prompt && X.prompt.kind, yPrompt: Y.prompt && Y.prompt.kind, errors: [...X.errors, ...Y.errors].slice(0, 4), room: await debugRoom(code) });
    verdict("f", "SETUP", "combat: damage assignment not reached", note.distribute);
    endGame(seats);
    return;
  }
  // e
  const t = did.attacked;
  const stepsX = note.combatX.filter((x) => x.turn === t).map((x) => x.step);
  const stepsY = note.combatY.filter((x) => x.turn === t).map((x) => x.step);
  check("e", stepsX.includes("Declare Blockers"), "combat flow after blockers are declared, for the attacking seat with an instant (Giant Growth) and an untapped Forest", note.combatX);
  check("e", stepsX.filter((x) => x === "Declare Attackers").length === 1 && stepsX.filter((x) => x === "Declare Blockers").length === 1, "combat is asked once after attackers and once after blockers, not again in the same step", stepsX);
  check("e", stepsY.includes("Declare Blockers"), "the defending seat with an instant is asked with flow combat after blockers too", note.combatY);
  // f
  const two = note.distribute.filter((d) => d.source === "Craw Wurm");
  const tr = note.distribute.filter((d) => d.source === "Colossal Dreadmaw x1");
  const tr2 = note.distribute.filter((d) => d.source === "Colossal Dreadmaw x2");
  if (two.length === 0) {
    verdict("f", "FAIL", "two blockers: no distribute prompt for Craw Wurm blocked by two Grizzly Bears", { distribute: note.distribute, blocks: note.blocks, after: note.after });
  } else {
    const d = two[0];
    check("f", d.total === 6 && d.among.length === 2 && Array.isArray(d.limits) && d.limits.length === 2 && d.totalMin !== undefined,
      "two blockers: distribute prompt with total 6, one limits row per blocker and totalMin", d);
    check("f", two.length >= 2 && !!two[1].errorBefore && /add up/.test(two[1].errorBefore.message),
      "a refused split (5 of 6) comes back as an error with a message and the prompt again", two[1] ? { error: two[1].errorBefore, again: { id: two[1].id, sameId: two[1].id === d.id } } : "no second prompt");
  }
  if (tr.length === 0) {
    verdict("f", "FAIL", "trample: no distribute prompt for Colossal Dreadmaw blocked by one Grizzly Bears", { distribute: note.distribute, after: note.after });
  } else {
    const d = tr[0];
    const seatRow = d.among.findIndex((x) => x.startsWith("seat "));
    const blockerRow = d.among.findIndex((x) => x === "Grizzly Bears");
    check("f", d.total === 6 && seatRow >= 0 && blockerRow >= 0 && d.limits && d.limits[blockerRow].min === 2,
      "trample: the defending player is a row and the blocker's min is its lethal damage (2)", d);
    say("combat: trample over one blocker, answer " + d.sent);
  }
  if (tr2.length) {
    say("combat: trample over two blockers, prompts and answers: " + JSON.stringify(tr2.map((x) => ({ total: x.total, totalMin: x.totalMin, among: x.among, limits: x.limits, sent: x.sent, errorBefore: x.errorBefore && x.errorBefore.message }))));
  }
  say("combat: after damage: " + JSON.stringify({ lifeBefore: note.lifeBefore, ...note.after }));
  const errs = [...X.errors, ...Y.errors].filter((e) => !/add up/.test(e.message));
  check("e", errs.length === 0, "combat: no error frames besides the refused split", errs.slice(0, 3));
  say("combat: priority prompts X: " + brief(X.asked.filter((x) => x.turn === t)));
  say("combat: priority prompts Y: " + brief(Y.asked.filter((x) => x.turn === t)));
  say("combat: other prompts X: " + brief(X.others.filter((x) => x.turn === t)) + " ; Y: " + brief(Y.others.filter((x) => x.turn === t)));
  endGame(seats);
  await sleep(800);
}

// ---------------------------------------------------------------- oktoall: "OK to all" with Hold off
async function oktoall() {
  // Seat 0 casts; seat 1 holds an instant and untapped Forests, so it can respond.
  const [C, R, code] = await open2("okall", [[["Forest", 40], ["Grizzly Bears", 20], ["Giant Growth", 20]], [["Forest", 40], ["Giant Growth", 30]]]);
  const seats = [C, R];
  const did = { casts: 0 };
  const note = { respond: [] };
  const handler = async (s, p, st) => {
    if (st.stage !== "playing") return;
    const own = st.activeSeat === s.id;
    if (p.kind !== "priority") return;
    if (s === R && p.flow === "respond") {
      note.respond.push({ turn: st.turn, step: st.step, stack: st.stack.length, casts: did.casts });
      if (st.stack.length === 2) return { kind: "pass", until: "stackEmpty" };      // OK to all
      if (did.casts === 4) did.done = true;
      return { kind: "pass" };
    }
    if (!own) return;
    if (s === R && !did.setupR) {
      did.setupR = st.turn;
      await s.drawUntil({ Forest: 2, "Giant Growth": 1 });
      await s.put("Forest", 2);
      return { kind: "pass", until: "endOfTurn" };
    }
    if (s === C && !did.setupC) {
      did.setupC = st.turn;
      await s.drawUntil({ Forest: 6, "Grizzly Bears": 3, "Giant Growth": 2 });
      await s.put("Forest", 6);
      await s.put("Grizzly Bears", 1);
      return { kind: "pass", until: "endOfTurn" };
    }
    if (s === C && did.setupR && st.turn > did.setupR && st.turn > did.setupC) {
      did.turn = did.turn || st.turn;
      if (st.turn !== did.turn) return "wait";
      const card = (name) => s.hand(name).find((o) => o.canAct);
      if (did.casts === 0) {
        const bear = card("Grizzly Bears");
        if (!bear) return;
        did.casts = 1;
        return { kind: "act", object: bear.id, hold: true };      // keeps priority after the spell
      }
      if (did.casts === 1 && !did.heldPass) {
        did.heldPass = true;
        note.heldPrompt = { flow: p.flow, held: p.held, stack: st.stack.length, step: st.step };
        return { kind: "pass" };                                  // a plain pass of the held priority
      }
      if (did.casts === 1) {
        // The spell resolved; the caster must be asked again in the same main phase.
        note.afterHeldPass = { step: st.step, flow: p.flow, stack: st.stack.length, bears: s.field("Grizzly Bears").length };
        const gg = card("Giant Growth");
        if (!gg) return;
        did.casts = 2;
        return { kind: "act", object: gg.id, hold: true };
      }
      if (did.casts === 2) {
        note.heldPrompt2 = { flow: p.flow, held: p.held, stack: st.stack.length };
        const gg = card("Giant Growth");
        if (!gg) return;
        did.casts = 3;
        return { kind: "act", object: gg.id };
      }
      if (did.casts === 3) {
        note.beforeLast = { step: st.step, stack: st.stack.length, respondSoFar: note.respond.length };
        const bear = card("Grizzly Bears");
        if (!bear) return;
        did.casts = 4;
        return { kind: "act", object: bear.id };
      }
      return "wait";
    }
    return { kind: "pass", until: "endOfTurn" };
  };
  const ok = await drive(seats, handler, () => !!did.done, 120000);
  if (!ok) {
    verdict("c", "SETUP", "oktoall: the script did not finish", { did, note, turn: C.state?.turn, step: C.state?.step, cPrompt: C.prompt && [C.prompt.kind, C.prompt.flow], rPrompt: R.prompt && [R.prompt.kind, R.prompt.flow], asked: C.asked.slice(-6), errors: [...C.errors, ...R.errors].slice(0, 3), room: await debugRoom(code) });
    endGame(seats);
    return;
  }
  check("c", note.heldPrompt?.held === true && note.heldPrompt.stack === 1, "act.hold keeps priority after the spell: the caster is asked again with held: true", note.heldPrompt);
  check("c", note.afterHeldPass?.step === "Precombat Main" && note.afterHeldPass.stack === 0 && note.afterHeldPass.bears === 2,
    "after a plain pass of a held priority the spell resolves and the caster is asked again in the same main phase", note.afterHeldPass);
  const two = note.respond.findIndex((r) => r.stack === 2);
  check("c", two >= 0 && note.heldPrompt2?.held === true && note.beforeLast?.stack === 0 && note.beforeLast.respondSoFar === two + 1,
    "OK to all on a stack of two: both resolve without another prompt for that seat", { respond: note.respond, beforeLast: note.beforeLast });
  const last = note.respond[note.respond.length - 1];
  check("c", last && last.stack === 1 && last.casts === 4 && note.respond.length === two + 2, "a spell cast after that is asked about again (flow respond)", note.respond);
  endGame(seats);
  await sleep(800);
}

if (want("turns")) await turns();
if (want("oktoall")) await oktoall();
if (want("hold")) await hold();
if (want("combat")) await combat();
const failed = report("flow-live");
setTimeout(() => process.exit(failed ? 1 : 0), 500);
