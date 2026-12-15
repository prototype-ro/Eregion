// QA: prompt kinds and answers the dev check never saw, in a FREEFORM lobby with small decks built around known cards.
// Seat 0 ("Caster") casts the test cards and answers in chosen ways; seat 1 ("Target") brings creatures, a planeswalker,
// Counterspell and a commander (Grizzly Bears) so that removal, blocks, planeswalker attacks and commander recast happen.
// Every prompt kind is recorded with a sample, the answer sent, and what followed (log lines, errors, next prompt).
// node qa/prompts.mjs <cards.json>
import { CHECK, call, createDeck, findObj, lobbyFor, loadCards, objectsOf, Player, priorityPlay, defaultStrategy, register, say, sleep } from "./lib.mjs";

const cards = loadCards(process.argv[2]);
const MAX_TURN = Number(process.env.QA_TURNS || 26);
const L = (name, qty, board = "main") => ({ name, qty, board });
const casterDeck = [
  L("Mana Confluence", 11), L("City of Brass", 7), L("Sol Ring", 4), L("Dark Ritual", 2), L("Lightning Bolt", 3),
  L("Demonic Tutor", 2), L("Fact or Fiction", 2), L("Arc Lightning", 2), L("Fireball", 2), L("Earthquake", 1),
  L("Abzan Charm", 2), L("Adaptive Automaton", 2), L("Soul Warden", 1), L("Impact Tremors", 1), L("Hill Giant", 3), L("Mind Rot", 1),
];
const targetDeck = [L("Grizzly Bears", 1, "commander"), L("Mana Confluence", 12), L("Grizzly Bears", 7), L("Llanowar Elves", 3), L("Jace Beleren", 3), L("Counterspell", 2), L("Craw Wurm", 2)];

const A = await register("Caster");
const B = await register("Target");
const dA = await createDeck(A, cards, "Prompt caster", casterDeck, "freeform");
const dB = await createDeck(B, cards, "Prompt target", targetDeck, "freeform");
const { code, lobby } = await lobbyFor([A, B], [dA, dB], { format: "freeform" });
say("setup", `freeform lobby ${code} format=${lobby.format} started`);

// ---------------------------------------------------------------- recording
const record = {}; // kind -> [{prompt, answer, after: []}]
const tests = {}; // named test -> result text
function note(name, text) {
  tests[name] = tests[name] ? tests[name] + " || " + text : text;
  say("test", `${name}: ${text}`);
}
function rec(pl, p, answer) {
  const list = (record[p.kind] = record[p.kind] || []);
  const entry = { who: pl.name, prompt: p, answer, after: [] };
  if (list.length < 6) list.push(entry);
  const start = pl.messages.length;
  setTimeout(() => {
    for (const { m } of pl.messages.slice(start, start + 40)) {
      if (m.t === "log" || m.t === "error") entry.after.push(m.t === "log" ? "log: " + m.text : `error ${m.code}: ${m.message}`);
      if (m.t === "prompt" && m.prompt) entry.after.push(`next prompt: ${m.prompt.kind} "${m.prompt.text.slice(0, 80)}"`);
    }
    entry.after = entry.after.slice(0, 8);
  }, 2500);
}

// ---------------------------------------------------------------- seat 0: the caster
const want = ["Sol Ring", "Soul Warden", "Impact Tremors", "Dark Ritual", "Adaptive Automaton", "Demonic Tutor", "Hill Giant", "Fact or Fiction", "Arc Lightning", "Abzan Charm", "Mind Rot", "Fireball", "Earthquake"];
const cast = new Set();
const flags = { cancelDone: false, doneTried: false, undoTried: false, poolPaid: false, resyncDone: false, boltCommander: false };
let lastCastName = null;

function caster(p, pl) {
  const s = pl.state;
  const src = p.source ? findObj(s, p.source)?.name : null;
  let a = null;
  switch (p.kind) {
    case "priority": {
      if (s && s.turn !== pl.triedTurn) {
        pl.triedTurn = s.turn;
        pl.tried.clear();
      }
      if (!s || s.activeSeat !== pl.you || !(s.phase === "main1" || s.phase === "main2") || s.stack.length) return rec(pl, p, { kind: "pass" }), { kind: "pass" };
      const me = pl.me(s);
      const hand = (me.hand || []).filter((o) => o.canAct);
      const land = hand.find((o) => /Land/.test(o.typeLine));
      if (land && pl.landTurn !== s.turn) {
        pl.landTurn = s.turn;
        return { kind: "act", object: land.id };
      }
      // Bolt the opposing commander when it is on the battlefield (commander recast test)
      const oppCmd = s.seats.find((x) => x.id !== pl.you).battlefield.find((o) => o.isCommander);
      const bolt = hand.find((o) => o.name === "Lightning Bolt");
      if (oppCmd && bolt && !pl.tried.has(bolt.id)) {
        pl.tried.add(bolt.id);
        flags.boltCommander = true;
        lastCastName = "Lightning Bolt";
        return { kind: "act", object: bolt.id };
      }
      for (const name of want) {
        if (cast.has(name) && !["Hill Giant", "Dark Ritual", "Sol Ring", "Adaptive Automaton"].includes(name)) continue;
        const o = hand.find((x) => x.name === name && !pl.tried.has(x.id));
        if (o) {
          pl.tried.add(o.id);
          lastCastName = name;
          return { kind: "act", object: o.id };
        }
      }
      return { kind: "pass" };
    }
    case "mana": {
      const spell = s?.stack[0]?.name || lastCastName;
      if (!flags.cancelDone && spell === "Hill Giant") {
        flags.cancelDone = true;
        const handBefore = pl.me(s).hand.length;
        a = { t: "cancel", id: p.id };
        rec(pl, p, a);
        setTimeout(() => {
          const st = pl.state;
          note("cancel during payment", `cancelled ${spell}: prompt was ${JSON.stringify({ cost: p.cost, payable: p.payable.length, pool: p.pool, cancellable: p.cancellable })}; 2 s later hand ${handBefore} -> ${pl.me(st).hand.length}, Hill Giant in hand=${pl.me(st).hand.some((o) => o.name === "Hill Giant")}, stack=${JSON.stringify(st.stack.map((o) => o.name))}, tapped lands=${pl.me(st).battlefield.filter((o) => o.tapped).length}, current prompt=${pl.prompt?.kind}`);
        }, 2000);
        return a;
      }
      pl.lastManaCost = p.cost;
      // The bridge lists every colour in the pool, also ones that cannot pay (see report): use only fitting ones.
      const generic = /\{\d+\}|\{X\}/.test(p.cost);
      const usable = p.pool.filter((c) => generic || p.cost.includes("{" + c + "}"));
      const key = p.text + JSON.stringify(p.pool) + JSON.stringify(p.payable);
      pl.manaRepeat = pl.manaRepeat.key === key ? { key, n: pl.manaRepeat.n + 1 } : { key, n: 0 };
      if (pl.manaRepeat.n >= 3) {
        note("mana prompt repeated unchanged", `${p.text} pool ${JSON.stringify(p.pool)} payable ${p.payable.length}: cancelled after 3 repeats`);
        return { t: "cancel", id: p.id };
      }
      if (usable.length && pl.manaRepeat.n === 0) {
        a = { kind: "mana", pool: usable[0] };
        if (!flags.poolPaid) {
          flags.poolPaid = true;
          const before = JSON.stringify(pl.me(s).manaPool);
          setTimeout(() => note("pay from pool", `prompt ${JSON.stringify({ text: p.text, cost: p.cost, pool: p.pool })}, answered pool ${p.pool[0]}; pool before ${before} after ${JSON.stringify(pl.me(pl.state).manaPool)}; next prompt ${pl.prompt?.kind} errors ${JSON.stringify(pl.errors.slice(-2).map((e) => e.code))}`), 1500);
        }
      } else if (!flags.doneTried && p.payable.length > 1) {
        flags.doneTried = true;
        a = { kind: "mana", done: true };
        const n = pl.errors.length;
        setTimeout(() => note("mana done:true (auto-pay)", `sent {kind:"mana",done:true} for ${spell} cost ${p.cost}: errors after ${JSON.stringify(pl.errors.slice(n).map((e) => e.code + ": " + e.message))}; next prompt ${pl.prompt?.kind} "${pl.prompt?.text?.slice(0, 60)}"`), 1500);
      } else if (!flags.undoTried && p.payable.length >= 1 && pl.lastManaSpell === spell && pl.lastManaKind === "source" && s.turn >= 6) {
        flags.undoTried = true;
        const before = pl.me(s).battlefield.filter((o) => o.tapped).length;
        pl.send({ t: "undo" });
        const n0 = pl.messages.length;
        setTimeout(() => {
          note("undo during payment", `sent {t:"undo"} while paying ${spell} (cost left ${p.cost}): tapped permanents ${before} -> ${pl.me(pl.state).battlefield.filter((o) => o.tapped).length}; open prompt now ${pl.prompt?.kind} "${pl.prompt?.text?.slice(0, 60)}" cost ${pl.prompt?.cost}; messages after undo ${JSON.stringify(pl.messages.slice(n0).map((x) => x.m.t + (x.m.t === "error" ? ":" + x.m.code : x.m.t === "log" ? ":" + x.m.text.slice(0, 60) : "")).slice(0, 8))}`);
          if (pl.prompt && pl.prompt.id === p.id) pl.onPrompt(pl.prompt); // nothing changed: go on paying
        }, 2000);
        return null;
      } else if (p.payable.length) {
        a = { kind: "mana", source: p.payable[0] };
      } else a = { t: "cancel", id: p.id };
      pl.lastManaSpell = spell;
      pl.lastManaKind = a.source ? "source" : a.pool ? "pool" : "other";
      break;
    }
    case "pick": {
      const opp = (id) => findObj(s, id)?.controller === "1";
      const full = p.text.match(/\(selected (\d+) of (\d+)/);
      pl.pickSame = pl.pickSame && pl.pickSame.text === p.text ? { text: p.text, n: pl.pickSame.n + 1 } : { text: p.text, n: 0 };
      if ((full && Number(full[1]) >= Number(full[2])) || (pl.pickSame.n >= 3 && p.min === 0)) {
        // the engine asks again after the whole answer was sent (see report): an empty pick means "done"
        if (!tests["pick re-asked after a whole answer"]) note("pick re-asked after a whole answer", `"${p.text}" min ${p.min} max ${p.max}; answered with an empty pick`);
        a = { kind: "pick", ids: [] };
      } else if (/library|Search|search/.test(p.text) || p.shown.length) {
        // library search: pick an untested card from the shown ones
        const prefer = p.shown.filter((o) => p.objects.includes(o.id)).sort((x, y) => (cast.has(x.name) ? 1 : 0) - (cast.has(y.name) ? 1 : 0));
        a = { kind: "pick", ids: prefer.slice(0, Math.max(1, Math.min(p.max, 1))).map((o) => o.id) };
      } else if (/\(selected \d+\)/.test(p.text) && !/ of \d/.test(p.text)) {
        // "any number of targets" arrives as one pick per target (see report): two targets, then an empty pick = done
        const n = Number(p.text.match(/\(selected (\d+)\)/)[1]);
        const cmd = p.objects.find((id) => findObj(s, id)?.isCommander && opp(id));
        const pickOne = n === 0 ? cmd || p.objects.find(opp) || "1" : p.seats.includes("1") ? "1" : p.objects.find(opp);
        a = { kind: "pick", ids: n >= 2 || !pickOne ? [] : [pickOne] };
      } else if (p.max >= 2) {
        // multi-pick: as many as allowed, opponents' things first
        const ids = [...p.objects.filter(opp), ...p.seats.filter((x) => x !== pl.you), ...p.objects.filter((x) => !opp(x))];
        a = { kind: "pick", ids: ids.slice(0, Math.min(p.max, 3)) };
      } else {
        const cmd = p.objects.find((id) => findObj(s, id)?.isCommander && opp(id));
        const objs = p.objects.filter(opp);
        a = { kind: "pick", ids: [cmd || objs[0] || p.seats.find((x) => x !== pl.you) || p.objects[0] || p.seats[0]].filter(Boolean) };
      }
      break;
    }
    case "number":
      a = { kind: "number", value: Math.min(p.max, Math.max(p.min, 2)) };
      break;
    case "distribute": {
      const amounts = {};
      let left = p.total;
      p.among.forEach((k, i) => {
        const v = i === p.among.length - 1 ? left : Math.floor(p.total / p.among.length);
        amounts[k] = v;
        left -= v;
      });
      a = { kind: "distribute", amounts };
      break;
    }
    case "piles": {
      const pile = p.piles[0].length >= p.piles[1].length ? 0 : 1;
      a = { kind: "piles", pile };
      break;
    }
    case "choice": {
      if (/color of mana/i.test(p.text) && pl.lastManaCost) {
        const names = { W: "White", U: "Blue", B: "Black", R: "Red", G: "Green" };
        const need = Object.keys(names).find((c) => pl.lastManaCost.includes("{" + c + "}"));
        const opt = need && p.options.find((o) => o.label === names[need]);
        if (opt) {
          a = { kind: "choice", keys: [opt.key] };
          break;
        }
      }
      const draw = p.options.find((o) => /draw/i.test(o.label));
      const construct = p.options.find((o) => /^Construct$/i.test(o.label));
      const opt = draw || construct || p.options.find((o) => !/^(cancel|done)$/i.test(o.label)) || p.options[0];
      a = { kind: "choice", keys: [opt.key] };
      break;
    }
    case "order":
      a = { kind: "order", ids: [...p.objects].reverse() };
      break;
    case "attackers": {
      const jace = s.seats.find((x) => x.id === "1").battlefield.find((o) => /Planeswalker/.test(o.typeLine));
      const def = jace && p.defenders.includes(jace.id) ? jace.id : "1";
      a = { kind: "attackers", attacks: p.canAttack.map((x) => ({ attacker: x, defender: def })) };
      break;
    }
    default:
      a = defaultStrategy(p, pl);
  }
  rec(pl, p, a);
  if (p.kind !== "priority" && p.kind !== "mana") say("caster", `${p.kind} "${p.text.slice(0, 70)}" src=${src} -> ${JSON.stringify(a).slice(0, 200)}`);
  return a;
}

// ---------------------------------------------------------------- seat 1: the target
let countered = false;
function target(p, pl) {
  const s = pl.state;
  let a;
  switch (p.kind) {
    case "priority": {
      const me = pl.me(s);
      const cs = (me?.hand || []).find((o) => o.name === "Counterspell" && o.canAct);
      if (!countered && cs && s.stack.length && s.stack[0].controller === "0" && s.stack[0].kind === "spell" && /Fact or Fiction|Fireball|Arc Lightning|Mind Rot|Earthquake/.test(s.stack[0].name)) {
        countered = true;
        a = { kind: "act", object: cs.id };
        say("target", `casting Counterspell at ${s.stack[0].name}`);
        break;
      }
      a = priorityPlay(p, pl);
      break;
    }
    case "yesNo":
      a = { kind: "yesNo", value: /command zone|commander/i.test(p.text) };
      break;
    case "blockers": {
      const att = p.attackers[0];
      a = { kind: "blockers", blocks: att ? p.canBlock.map((b) => ({ blocker: b, attacker: att })) : [] };
      break;
    }
    case "pick": {
      if (p.max >= 2) a = { kind: "pick", ids: [...p.objects, ...p.seats].slice(0, Math.max(p.min, 2)) };
      else {
        const stackSpell = p.objects.find((id) => s.stack.some((o) => o.id === id));
        a = { kind: "pick", ids: [stackSpell || p.objects[0] || p.seats.find((x) => x !== pl.you) || p.seats[0]] };
      }
      break;
    }
    default:
      a = defaultStrategy(p, pl);
  }
  rec(pl, p, a);
  if (p.kind !== "priority" && p.kind !== "mana") say("target", `${p.kind} "${p.text.slice(0, 70)}" -> ${JSON.stringify(a).slice(0, 200)}`);
  return a;
}

const pa = new Player(A, code, { delay: 60, strategy: caster });
const pb = new Player(B, code, { delay: 60, strategy: target, noAttack: true, prefer: (o) => (/Planeswalker/.test(o.typeLine) ? 50 : 0) + (o.isCommander ? 40 : 0) + (/Creature/.test(o.typeLine) ? 10 : 0) });

// Track casts from the log, commander zone moves, combat facts.
const seenLogs = [];
pa.onMessage = (m, pl) => {
  if (m.t === "log") {
    seenLogs.push(m.text);
    const c = m.text.match(/^Caster casts (.+?)(?: \[| targeting | from )/);
    if (c) cast.add(c[1]);
  }
  if (m.t === "state") {
    const st = m.state;
    for (const c of st.combat) {
      const def = findObj(st, c.defending);
      if (def && /Planeswalker/.test(def.typeLine) && !tests["attack a planeswalker"]) note("attack a planeswalker", `combat entry ${JSON.stringify(c)} defending = ${def.name} (loyalty ${def.loyalty})`);
      if (c.blockers.length >= 2 && !tests["several blockers on one attacker"]) note("several blockers on one attacker", `combat entry ${JSON.stringify({ attacker: findObj(st, c.attacker)?.name, blockers: c.blockers.map((b) => findObj(st, b)?.name) })}`);
    }
  }
};

await pa.connectWithTicket();
await pb.connectWithTicket();
await pa.waitFor(() => pa.state?.stage === "playing", 30000, "playing");

let lastTurn = 0;
let lastProgress = Date.now();
const deadline = Date.now() + Number(process.env.QA_SECONDS || 600) * 1000;
while (Date.now() < deadline && (pa.state?.turn || 0) <= MAX_TURN && !pa.over) {
  await sleep(300);
  const t = pa.state?.turn || 0;
  if (t !== lastTurn) {
    lastTurn = t;
    lastProgress = Date.now();
    const s = pa.state;
    say("turn", `turn ${t} active ${s.activeSeat} life ${s.seats.map((x) => x.id + ":" + x.life).join(" ")} caster bf ${pa.me().battlefield.map((o) => o.name).join(",").slice(0, 160)} | target bf ${s.seats.find((x) => x.id === "1").battlefield.filter((o) => !/Land/.test(o.typeLine)).map((o) => o.name + (o.isCommander ? "*" : "")).join(",")} cmd zone ${s.seats.find((x) => x.id === "1").command.map((o) => o.name)}`);
  }
  if (!flags.resyncDone && t >= 4 && pa.prompt) {
    flags.resyncDone = true;
    const n = pa.messages.length;
    const openId = pa.prompt.id;
    pa.send({ t: "resync" });
    await sleep(1200);
    const after = pa.messages.slice(n).map((x) => x.m.t + (x.m.t === "prompt" ? ":" + (x.m.prompt ? x.m.prompt.id : "null") : x.m.t === "state" ? ":" + x.m.seq : ""));
    note("resync", `open prompt ${openId}; after {t:"resync"}: ${JSON.stringify(after.slice(0, 6))}`);
  }
  if (Date.now() - lastProgress > 90000) {
    say("check", `STALL at turn ${t}: caster prompt ${pa.prompt?.kind} "${pa.prompt?.text}" target prompt ${pb.prompt?.kind} "${pb.prompt?.text}"`);
    break;
  }
}

// commander recast evidence from the log
const cmdLogs = seenLogs.filter((l) => /Grizzly Bears/.test(l) && /command|casts|dies|graveyard/i.test(l));
note("commander cast / dies / recast (log lines)", JSON.stringify(cmdLogs.slice(0, 12)));
const castBears = pb.answerLog.filter((x) => x.answer.kind === "act").length;
void castBears;

say("summary", "cards the caster cast: " + JSON.stringify([...cast]));
for (const [kind, list] of Object.entries(record)) {
  for (const e of list.slice(0, kind === "priority" || kind === "mana" ? 1 : 3)) {
    say("prompt", `${kind} (${e.who}): ${JSON.stringify(e.prompt).slice(0, 900)}\n        answer: ${JSON.stringify(e.answer)}\n        after: ${JSON.stringify(e.after)}`);
  }
}
const counts = {};
for (const pl of [pa, pb]) for (const { m } of pl.messages) if (m.t === "prompt" && m.prompt) counts[m.prompt.kind] = (counts[m.prompt.kind] || 0) + 1;
say("summary", "prompt kinds received: " + JSON.stringify(counts));
say("summary", "errors: " + JSON.stringify([...pa.errors, ...pb.errors].map((e) => e.code + ": " + e.message.slice(0, 100))));
for (const [k, v] of Object.entries(tests)) say("summary", `TEST ${k}: ${v}`);

pa.send({ t: "concede" });
await pb.waitFor(() => pb.over, 15000, "over");
const lob = await call("GET", `/api/play/lobbies/${code}`, { token: A.token });
say("end", `over=${JSON.stringify(pb.over)} lobby status=${lob.json?.status} result=${JSON.stringify(lob.json?.result)}`);
const rep = CHECK.report();
say("conformance", `messages: ${JSON.stringify(CHECK.counts)}; violations ${rep.length}`);
for (const x of rep) say("conformance", `${x.count}x ${x.rule}\n      sample: ${x.sample}`);
pa.disconnect();
pb.disconnect();
await sleep(300);
process.exit(0);
