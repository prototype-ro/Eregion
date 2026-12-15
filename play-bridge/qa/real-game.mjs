// QA: lobby to game with real 100-card Commander decks through the real backend and the real bridge.
// node qa/real-game.mjs <cards.json> <turns> <deck.tsv> <deck.tsv> [...]   (one TSV per seat)
// Env: QA_CONCEDE=1 to concede down to seat 0 at the end and check the game end chain.
import { API, CHECK, call, createDeck, findObj, lobbyFor, loadCards, objectsOf, Player, register, say, sleep, ticket, tsvDeck } from "./lib.mjs";

const [cardsPath, turnsArg, ...tsvs] = process.argv.slice(2);
const TURNS = Number(turnsArg);
const FORMAT = process.env.QA_FORMAT || "commander";
const cards = loadCards(cardsPath);
const N = tsvs.length;
const NAMES = ["Elrond", "Galadriel", "Celeborn", "Arwen", "Glorfindel", "Cirdan", "Erestor", "Lindir"];

const events = { lands: 0, spells: 0, targetedSpells: new Set(), commanderCasts: [], commanderOnField: new Set(), commanderDamage: {}, attacks: 0, blocks: 0, manaAnswers: 0, deaths: 0 };

const seenCommanderZone = {};
const users = [];
for (let i = 0; i < N; i++) users.push(await register(NAMES[i]));
const decks = [];
for (let i = 0; i < N; i++) {
  const lines = tsvDeck(tsvs[i]);
  const total = lines.reduce((a, l) => a + l.qty, 0);
  decks.push(await createDeck(users[i], cards, "Real deck " + i, lines, FORMAT));
  say("setup", `${users[i].name}: deck ${tsvs[i].split("/").pop().slice(0, 8)} with ${total} cards, commander ${lines.filter((l) => l.board === "commander").map((l) => l.name)}`);
}
const { code, seatOf } = await lobbyFor(users, decks, { format: FORMAT });
say("setup", `lobby ${code} (${FORMAT}) started with ${N} seats; seats ${JSON.stringify(Object.fromEntries(users.map((u) => [u.name, seatOf[u.id]])))}`);

const players = users.map((u) => new Player(u, code, { delay: 20, verbose: true }));
for (const p of players) {
  p.onMessage = (m, pl) => {
    if (m.t === "state") observe(m.state, pl);
  };
}
// First player connects alone, the rest after: the room must start on the first ticket.
await players[0].connectWithTicket();
await sleep(1000);
for (const p of players.slice(1)) await p.connectWithTicket();
for (const p of players) await p.waitFor(() => p.you !== null, 20000, "hello");
say("check", "hello.you per player: " + players.map((p) => `${p.name}=${p.you} (lobby seat ${seatOf[p.user.id]})`).join(", "));

function observe(s, pl) {
  if (pl !== players[0] && pl.you !== "0") {
    // count shared events from one viewer only, except commander damage (anyone)
  }
  for (const seat of s.seats) {
    for (const [k, v] of Object.entries(seat.commanderDamage)) events.commanderDamage[`${k} -> seat ${seat.id}`] = v;
  }
  if (pl !== players[0]) return;
  for (const o of s.stack) {
    if (o.kind === "spell" && o.targets.length) events.targetedSpells.add(`${o.name} -> ${o.targets.map((t) => (findObj(s, t)?.name || "seat " + t)).join(", ")}`);
    if (o.kind === "spell" && o.isCommander && !events.commanderCasts.some((x) => x.endsWith(o.id))) events.commanderCasts.push(`turn ${s.turn}: ${o.name} cost ${o.manaCost} ${o.id}`);
  }
  for (const seat of s.seats) {
    for (const o of seat.battlefield) if (o.isCommander) events.commanderOnField.add(`${o.name} (seat ${seat.id})`);
    seenCommanderZone[seat.id] = seat.command.map((o) => o.name);
  }
  for (const c of s.combat) {
    const key = s.turn + ":" + c.attacker;
    if (!events._att) events._att = new Set();
    if (!events._att.has(key)) {
      events._att.add(key);
      events.attacks++;
    }
    for (const b of c.blockers) {
      if (!events._blk) events._blk = new Set();
      if (!events._blk.has(key + b)) {
        events._blk.add(key + b);
        events.blocks++;
      }
    }
    const att = findObj(s, c.attacker);
    if (att?.isCommander) events.commanderAttacks = (events.commanderAttacks || 0) + 0, (events._ca = events._ca || new Set()).add(`turn ${s.turn}: ${att.name} -> ${c.defending}`);
  }
}

const deadline = Date.now() + Number(process.env.QA_SECONDS || 900) * 1000;
let lastTurn = 0;
let lastProgress = Date.now();
const turnOrder = [];
while (Date.now() < deadline) {
  const s = players[0].state;
  const t = s?.turn || 0;
  if (t !== lastTurn) {
    lastTurn = t;
    lastProgress = Date.now();
    if (turnOrder.length < N) turnOrder.push(s.activeSeat);
    const lives = s.seats.map((x) => `${x.id}:${x.life}${x.lost ? "(lost)" : ""}`).join(" ");
    say("turn", `turn ${t} active ${s.activeSeat} lives ${lives} bf ${s.seats.map((x) => x.battlefield.length).join("/")}`);
  }
  if (t > TURNS || players.some((p) => p.over)) break;
  if (Date.now() - lastProgress > 120000) {
    say("check", "STALL: no new turn for 120 s. Open prompts: " + players.map((p) => `${p.name}:${p.prompt ? p.prompt.kind + " " + p.prompt.text.slice(0, 80) : "none"}`).join(" | "));
    break;
  }
  await sleep(250);
}

const s0 = players[0].state;
say("check", `turn order (active seat of the first ${N} turns) ${JSON.stringify(turnOrder)}; state.seats order per viewer ${players.map((p) => p.name + ":" + JSON.stringify(p.state?.seats.map((x) => x.id))).join(" ")}`);
say("result", `reached turn ${s0?.turn} (target ${TURNS})`);

// ------------------------------------------------------------------ prompt and answer kinds
const kinds = {};
const answers = {};
for (const p of players) {
  for (const { m } of p.messages) if (m.t === "prompt" && m.prompt) kinds[m.prompt.kind] = (kinds[m.prompt.kind] || 0) + 1;
  for (const a of p.answerLog) answers[a.answer.kind] = (answers[a.answer.kind] || 0) + 1;
}
say("result", "prompt kinds received: " + JSON.stringify(kinds));
say("result", "answers sent: " + JSON.stringify(answers));
say("result", "errors received: " + JSON.stringify(players.map((p) => [p.name, p.errors.map((e) => e.code + ": " + e.message.slice(0, 120))])));
const acts = {};
for (const p of players) for (const a of p.answerLog) if (a.answer.kind === "act") acts[p.name] = (acts[p.name] || 0) + 1;
say("result", "act answers (lands + spells + abilities) per player: " + JSON.stringify(acts));
say("result", "events: " + JSON.stringify({ attacks: events.attacks, blocks: events.blocks, targetedSpells: [...events.targetedSpells].slice(0, 15), commanderCasts: events.commanderCasts, commanderOnField: [...events.commanderOnField], commanderAttacks: [...(events._ca || [])].slice(0, 10), commanderDamage: events.commanderDamage }));

// ------------------------------------------------------------------ feel: priority prompts per player per turn
let totalPrio = 0;
let totalIdle = 0;
const perTurn = [];
for (const p of players) {
  const rows = Object.entries(p.turnStats).filter(([t]) => Number(t) >= 1);
  const pr = rows.reduce((a, [, v]) => a + v.priority, 0);
  const idle = rows.reduce((a, [, v]) => a + v.idle, 0);
  const own = rows.filter(([, v]) => v.active);
  const other = rows.filter(([, v]) => !v.active);
  totalPrio += pr;
  totalIdle += idle;
  perTurn.push(`${p.name}(seat ${p.you}): ${pr} priority prompts over ${rows.length} turns, ${idle} with no canAct object; own turns avg ${(own.reduce((a, [, v]) => a + v.priority, 0) / Math.max(1, own.length)).toFixed(1)}, others' turns avg ${(other.reduce((a, [, v]) => a + v.priority, 0) / Math.max(1, other.length)).toFixed(1)}`);
}
say("feel", perTurn.join("\n            "));
say("feel", `total priority prompts ${totalPrio}, with nothing to do ${totalIdle} (${((100 * totalIdle) / Math.max(1, totalPrio)).toFixed(0)}%)`);
say("feel", "per-turn detail seat 0: " + JSON.stringify(players[0].turnStats));

// ------------------------------------------------------------------ images on cards: every visible card has an image of its own deck
let noImage = 0;
let imgs = 0;
for (const p of players) {
  for (const o of objectsOf(p.state)) {
    if (o.kind === "card" && o.name) {
      if (o.image) imgs++;
      else noImage++;
    }
  }
}
say("result", `visible cards with image ${imgs}, without ${noImage} (last states)`);

// ------------------------------------------------------------------ game end
if (process.env.QA_CONCEDE === "1") {
  const before = await ticket(users[1], code);
  for (let i = N - 1; i >= 1; i--) {
    players[i].send({ t: "concede" });
    say("end", `${players[i].name} concedes`);
    await sleep(3000);
    const lost = players[0].state.seats.find((x) => x.id === players[i].you)?.lost;
    say("end", `seat ${players[i].you} shown lost=${lost} to seat 0; over so far: ${JSON.stringify(players[0].over)}`);
  }
  await players[0].waitFor(() => players[0].over, 20000, "over");
  say("end", "over.winners per player: " + players.map((p) => `${p.name}=${JSON.stringify(p.over)}`).join(" "));
  say("end", "final stage seen by seat 0: " + players[0].state.stage);
  await sleep(3000);
  const lob = await call("GET", `/api/play/lobbies/${code}`, { token: users[0].token });
  say("end", `GET lobby after the end: ${lob.status} status=${lob.json?.status} result=${JSON.stringify(lob.json?.result)}`);
  const after = await ticket(users[1], code);
  say("end", `POST ticket after the end: ${after.status} ${after.error || ""}`);
  if (before.status === 200) {
    const pl = new Player(users[1], code, { verbose: true });
    try {
      await pl.connect(before.ticket);
      await sleep(2500);
      say("end", `ticket issued before the end, used after: first messages ${JSON.stringify(pl.messages.slice(0, 4).map((x) => x.m.t + (x.m.t === "error" ? " " + x.m.code : "") + (x.m.t === "over" ? " " + JSON.stringify(x.m.winners) : "")))} closed=${JSON.stringify(pl.closed)}`);
    } catch (e) {
      say("end", "connect with pre-end ticket failed: " + e.message);
    }
    pl.disconnect();
  }
}

// ------------------------------------------------------------------ conformance
const rep = CHECK.report();
say("conformance", `messages checked: ${JSON.stringify(CHECK.counts)}; violations: ${rep.length}`);
for (const r of rep) say("conformance", `${r.count}x ${r.rule}\n      sample: ${r.sample}`);
for (const p of players) p.disconnect();
await sleep(500);
process.exit(0);
