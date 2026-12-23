import assert from "node:assert/strict";
import { test } from "node:test";
import { acked, backlog, bannerMs, BEAT_MS, block, COMBAT_STAGGER_MS, damageText, emptyQueue, FAST_RATE, groupStart, hitStrength, hurry, isIdle, isSettled, planBeats, push, queueBanners, release, take, type BeatQueue, type QueueOptions } from "./beats.ts";
import { FX_DEFAULTS, paceFx } from "./fx.ts";
import { DEFAULT_SPEED, loadSpeed, nextSpeed, paceOf, SPEED_FACTOR, storeSpeed } from "./pace.ts";
import type { GameObject, Seat, ServerMessage, TableState } from "./protocol.ts";

function obj(id: string, overrides: Partial<GameObject> = {}): GameObject {
  const name = overrides.name ?? `Card ${id}`;
  return {
    id, name, faceDown: false, kind: "card", typeLine: "Creature", manaCost: "{1}{R}", rulesText: "", power: "2", toughness: "2", loyalty: null,
    owner: "a", controller: "a", tapped: false, summoningSick: false, counters: {}, damage: 0, attachedTo: null, targets: [], isCommander: false,
    image: { setCode: "x", collectorNumber: "1", normal: `https://cards.scryfall.io/${name}.jpg`, artCrop: null, back: null }, canAct: false, ...overrides,
  };
}

function seat(id: string, overrides: Partial<Seat> = {}): Seat {
  return {
    id, name: id, userId: null, connected: true, lost: false, life: 40, counters: {}, commanderDamage: {}, manaPool: { W: 0, U: 0, B: 0, R: 0, G: 0, C: 0 },
    handCount: 0, libraryCount: 50, sleeve: null, playmat: null, hand: null, battlefield: [], graveyard: [], exile: [], command: [], ...overrides,
  };
}

function table(seats: Seat[], patch: Partial<TableState> = {}): TableState {
  return { stage: "playing", turn: 3, phase: "main1", step: "Main", activeSeat: "b", prioritySeat: "a", seats, stack: [], combat: [], ...patch };
}

let seq = 0;
const state = (value: TableState): Extract<ServerMessage, { t: "state" }> => ({ t: "state", seq: (seq += 1), state: value });
const FAST: QueueOptions = { you: "a", pace: 1 };

/** A small driver, as the table's hook is one: pushes, takes, and says the table drew what it was handed. */
function driver(options: QueueOptions = FAST) {
  let queue: BeatQueue = emptyQueue;
  const shown: ServerMessage[] = [];
  return {
    get queue() {
      return queue;
    },
    shown,
    states: () => shown.filter((message) => message.t === "state").map((message) => (message as { seq: number }).seq),
    push(message: ServerMessage, now: number) {
      const result = push(queue, message, now);
      queue = result.queue;
      shown.push(...result.out);
    },
    /** Takes, acknowledging each snapshot handed over, until nothing more comes at this time. Returns the wait. */
    take(now: number): number | null {
      for (;;) {
        const result = take(queue, now, options);
        queue = result.queue;
        shown.push(...result.out);
        if (!result.out.some((message) => message.t === "state")) return result.wait;
        queue = acked(queue, null);
      }
    },
    hurry(now: number) {
      queue = hurry(queue, now);
    },
    set(next: BeatQueue) {
      queue = next;
    },
  };
}

// ---- Some snapshots ----

const bear = obj("1", { name: "Bear", controller: "b", owner: "b" });
const mine = obj("2", { name: "Knight" });
const quiet = table([seat("a", { battlefield: [mine] }), seat("b", { battlefield: [bear] })]);
const theirSpell = obj("50", { name: "Lightning Bolt", kind: "spell", typeLine: "Instant", manaCost: "{R}", controller: "b", owner: "b", targets: ["2"] });
const casting = table([seat("a", { battlefield: [mine] }), seat("b", { battlefield: [bear] })], { stack: [theirSpell] });
const burnt = table([seat("a", { graveyard: [obj("60", { name: "Knight" })] }), seat("b", { battlefield: [bear], graveyard: [obj("51", { name: "Lightning Bolt", typeLine: "Instant", manaCost: "{R}", owner: "b", controller: "b" })] })]);
const nextStep = table([seat("a", { battlefield: [mine] }), seat("b", { battlefield: [bear] })], { step: "End" });
const tappedOut = table([seat("a", { battlefield: [mine] }), seat("b", { battlefield: [{ ...bear, tapped: true }] })], { step: "End" });

// ---- The beats of a snapshot ----

test("another player's spell is a cast beat; an ability a shorter one; the player's own cast holds nothing", () => {
  const cast = planBeats(quiet, casting, "a");
  assert.deepEqual(cast.beats.map((beat) => [beat.kind, beat.ms]), [["cast", 700]]);
  assert.equal(cast.hold, 700);
  assert.equal(cast.ambient, false);
  const ability = table(quiet.seats, { stack: [{ ...theirSpell, kind: "ability" }] });
  assert.equal(planBeats(quiet, ability, "a").hold, 400);
  // The same spell, seen by the player who cast it: no wait, and still not something to leave out.
  const own = planBeats(quiet, casting, "b");
  assert.equal(own.hold, 0);
  assert.equal(own.ambient, false);
});

test("a resolution with a lethal hit holds for the hit and for the death, and is vital", () => {
  const plan = planBeats(casting, burnt, "a");
  assert.deepEqual(plan.beats.map((beat) => beat.kind), ["resolve", "deaths"]);
  assert.equal(plan.vital, true);
  // The death starts with the blow, and the snapshot holds until the death has had its time.
  assert.equal(plan.hold, Math.max(BEAT_MS.resolve, 300 + BEAT_MS.deaths));
});

test("a step change, a tap and a draw are ambient: no hold, nothing vital", () => {
  for (const after of [nextStep, tappedOut]) {
    const plan = planBeats(quiet, after, "a");
    assert.equal(plan.hold, 0);
    assert.equal(plan.ambient, true);
    assert.equal(plan.vital, false);
  }
});

test("a life change with no damage behind it holds nothing but is vital", () => {
  const gained = table([seat("a", { battlefield: [mine], life: 43 }), seat("b", { battlefield: [bear] })]);
  const plan = planBeats(quiet, gained, "a");
  assert.equal(plan.vital, true);
  assert.equal(plan.ambient, false);
  assert.equal(plan.hold, 0);
});

test("attackers and blockers each get their beat when they are declared, not again while they stand", () => {
  const attack = table(quiet.seats, { phase: "combat", step: "Declare attackers", combat: [{ attacker: "1", defending: "a", blockers: [] }] });
  assert.deepEqual(planBeats(quiet, attack, "a").beats.map((beat) => [beat.kind, beat.ms]), [["attackers", 500]]);
  const blocked = table(quiet.seats, { phase: "combat", step: "Declare blockers", combat: [{ attacker: "1", defending: "a", blockers: ["2"] }] });
  // The player's own blockers hold nothing: they declared them. To the attacker they are something to read.
  assert.deepEqual(planBeats(attack, blocked, "a").beats.map((beat) => [beat.kind, beat.ms]), [["blockers", 0]]);
  assert.deepEqual(planBeats(attack, blocked, "b").beats.map((beat) => [beat.kind, beat.ms]), [["blockers", 500]]);
  assert.deepEqual(planBeats(quiet, attack, "b").beats.map((beat) => [beat.kind, beat.ms]), [["attackers", 0]]);
  assert.equal(planBeats(quiet, attack, "b").ambient, false);
  assert.equal(planBeats(blocked, { ...blocked, step: "First strike damage" }, "a").ambient, true);
});

test("combat damage plays group after group, 120 ms apart, 500 ms each", () => {
  const wolf = obj("3", { name: "Wolf", controller: "b", owner: "b", power: "3" });
  const seats = [seat("a", { battlefield: [mine] }), seat("b", { battlefield: [bear, wolf] })];
  const before = table(seats, { phase: "combat", step: "Declare blockers", combat: [{ attacker: "1", defending: "a", blockers: [] }, { attacker: "3", defending: "a", blockers: [] }] });
  const after = table([seat("a", { battlefield: [mine], life: 35 }), seats[1]], { phase: "combat", step: "Combat damage", combat: [] });
  const plan = planBeats(before, after, "a");
  assert.deepEqual(plan.beats.map((beat) => [beat.kind, beat.at]), [["combatDamage", 0], ["combatDamage", COMBAT_STAGGER_MS]]);
  assert.equal(plan.hold, 500 + COMBAT_STAGGER_MS);
  assert.equal(plan.vital, true);
  assert.equal(groupStart(plan, 0), 0);
  assert.equal(groupStart(plan, 1), COMBAT_STAGGER_MS);
});

test("a permanent that arrives is an arrival; three creatures dying together are a board wipe", () => {
  const land = table([seat("a", { battlefield: [mine] }), seat("b", { battlefield: [bear, obj("9", { name: "Forest", typeLine: "Land", manaCost: "", owner: "b", controller: "b" })] })]);
  assert.deepEqual(planBeats(quiet, land, "a").beats.map((beat) => [beat.kind, beat.ms]), [["arrivals", 450]]);
  // The player's own land holds nothing, so the question after it is not kept waiting; it is still not ambient.
  assert.deepEqual(planBeats(quiet, land, "b").beats.map((beat) => [beat.kind, beat.ms]), [["arrivals", 0]]);
  assert.equal(planBeats(quiet, land, "b").ambient, false);
  const three = [obj("11", { name: "A" }), obj("12", { name: "B" }), obj("13", { name: "C" })];
  const full = table([seat("a", { battlefield: three }), seat("b")]);
  const empty = table([seat("a", { graveyard: [obj("21", { name: "A" }), obj("22", { name: "B" }), obj("23", { name: "C" })] }), seat("b")]);
  const plan = planBeats(full, empty, "a");
  assert.deepEqual(plan.beats.map((beat) => [beat.kind, beat.ms]), [["wipe", 1400]]);
  assert.equal(plan.vital, true);
});

test("nothing is planned for a first snapshot or before the game is playing", () => {
  assert.equal(planBeats(null, casting, "a").hold, 0);
  assert.equal(planBeats({ ...quiet, stage: "pregame" }, casting, "a").hold, 0);
});

// ---- The queue ----

test("two snapshots arriving in the same tick are both played, the second after the first one's beat", () => {
  const q = driver();
  const first = state(quiet);
  q.push(first, 0);
  q.take(0);
  const cast = state(casting);
  const resolved = state(burnt);
  q.push(cast, 10);
  q.push(resolved, 10);
  const wait = q.take(10);
  assert.deepEqual(q.states(), [first.seq, cast.seq]);
  assert.equal(wait, 700);
  // Not before its time.
  q.take(10 + 699);
  assert.deepEqual(q.states(), [first.seq, cast.seq]);
  q.take(10 + 700);
  assert.deepEqual(q.states(), [first.seq, cast.seq, resolved.seq]);
});

test("a snapshot is not handed over until the table has drawn the one before, even with nothing to hold", () => {
  let queue = emptyQueue;
  queue = push(queue, state(quiet), 0).queue;
  queue = push(queue, state(nextStep), 0).queue;
  const first = take(queue, 0, FAST);
  assert.equal(first.out.length, 1);
  // Not acknowledged: the second stays, whatever the clock says.
  const stuck = take(first.queue, 5000, FAST);
  assert.equal(stuck.out.length, 0);
  const second = take(acked(first.queue, quiet), 5000, FAST);
  assert.equal(second.out.length, 1);
});

test("what is not a snapshot follows the snapshot it came after, in order, without waiting for that snapshot's beat", () => {
  const q = driver();
  const first = state(quiet);
  q.push(first, 0);
  q.take(0);
  const prompt: ServerMessage = { t: "prompt", prompt: null };
  const log: ServerMessage = { t: "log", seq: 1, text: "b casts Lightning Bolt" };
  q.push(state(casting), 0);
  q.push(log, 0);
  q.push(prompt, 0);
  q.push(state(burnt), 0);
  const late: ServerMessage = { t: "log", seq: 2, text: "Knight dies" };
  q.push(late, 0);
  q.take(0);
  // The cast, its log line and the question about it are on show at once; the resolution and its line wait.
  assert.deepEqual(q.shown.slice(1).map((message) => message.t), ["state", "log", "prompt"]);
  q.take(700);
  assert.deepEqual(q.shown.slice(4).map((message) => message.t), ["state", "log"]);
});

test("a refusal goes straight to the table, past whatever waits", () => {
  const q = driver();
  const first = state(quiet);
  q.push(first, 0);
  q.take(0);
  q.push(state(casting), 0);
  q.take(0);
  q.push(state(burnt), 0);
  q.push({ t: "error", code: "illegal", message: "Not now." }, 5);
  assert.equal(q.shown.at(-1)?.t, "error");
  assert.equal(backlog(q.queue), 1);
});

test("the speed multiplier stretches every hold", () => {
  for (const pace of [1, 1.6, 2.4]) {
    const q = driver({ you: "a", pace });
    q.push(state(quiet), 0);
    q.take(0);
    q.push(state(casting), 0);
    assert.equal(Math.round(q.take(0) ?? 0), Math.round(700 * pace));
  }
});

test("a backlog over three plays fast, and leaves out what is only ambient", () => {
  const q = driver();
  const first = state(quiet);
  q.push(first, 0);
  q.take(0);
  const cast = state(casting);
  const step = state({ ...casting, step: "End" });
  const again = state({ ...casting, step: "Cleanup" });
  const resolved = state(burnt);
  for (const message of [cast, step, again, resolved]) q.push(message, 0);
  assert.equal(backlog(q.queue), 4);
  const wait = q.take(0);
  assert.equal(q.queue.rate, FAST_RATE);
  assert.ok(Math.abs((wait ?? 0) - 700 / FAST_RATE) < 0.001);
  q.take(700 / FAST_RATE);
  // The two step changes were left out; the resolution, with its death, was not.
  assert.deepEqual(q.states(), [first.seq, cast.seq, resolved.seq]);
  // Once it has caught up, the next snapshot plays at the plain rate again.
  q.take(5000);
  q.push(state({ ...burnt, stack: [{ ...theirSpell, targets: [] }] }), 5000);
  assert.equal(q.take(5000), 700);
  assert.equal(q.queue.rate, 1);
});

test("three waiting is not a backlog: they play at the plain rate, every one", () => {
  const q = driver();
  const first = state(quiet);
  q.push(first, 0);
  q.take(0);
  const cast = state(casting);
  const step = state({ ...casting, step: "End" });
  const resolved = state(burnt);
  for (const message of [cast, step, resolved]) q.push(message, 0);
  assert.equal(q.take(0), 700);
  q.take(700);
  q.take(700);
  assert.deepEqual(q.states(), [first.seq, cast.seq, step.seq, resolved.seq]);
});

test("damage, deaths and life changes are never left out, however long the backlog", () => {
  const q = driver();
  const first = state(quiet);
  q.push(first, 0);
  q.take(0);
  const hurt = state(table([seat("a", { battlefield: [{ ...mine, damage: 1 }] }), seat("b", { battlefield: [bear] })]));
  const drained = state(table([seat("a", { battlefield: [{ ...mine, damage: 1 }], life: 38 }), seat("b", { battlefield: [bear] })]));
  const died = state(table([seat("a", { life: 38, graveyard: [obj("60", { name: "Knight" })] }), seat("b", { battlefield: [bear] })]));
  const steps = [0, 1, 2, 3, 4, 5].map((i) => state({ ...died.state, step: `Step ${i}` }));
  for (const message of [hurt, drained, died, ...steps]) q.push(message, 0);
  let now = 0;
  for (let i = 0; i < 40 && !isIdle(q.queue, now); i += 1) now += q.take(now) ?? 0;
  const seen = q.states();
  for (const vital of [hurt, drained, died]) assert.ok(seen.includes(vital.seq), `snapshot ${vital.seq} was shown`);
  // The step changes between were left out, but the last snapshot is always shown: the table ends on the game as it is.
  assert.equal(seen.at(-1), steps.at(-1)!.seq);
  assert.ok(seen.length < 1 + 3 + steps.length);
});

test("an ambient snapshot with a question after it is not left out: the question is about that board", () => {
  const q = driver();
  const first = state(quiet);
  q.push(first, 0);
  q.take(0);
  const cast = state(casting);
  const step = state({ ...casting, step: "End" });
  q.push(cast, 0);
  q.push(step, 0);
  q.push({ t: "prompt", prompt: null }, 0);
  q.push(state({ ...casting, step: "Cleanup" }), 0);
  q.push(state(burnt), 0);
  let now = 0;
  for (let i = 0; i < 20 && !isIdle(q.queue, now); i += 1) now += q.take(now) ?? 0;
  assert.ok(q.states().includes(step.seq));
});

test("player input cuts the beat on show and plays what waits fast; with nothing going on it changes nothing", () => {
  const q = driver();
  const first = state(quiet);
  q.push(first, 0);
  q.take(0);
  // Nothing waits, nothing holds: an answer does not make the next thing fast.
  q.hurry(0);
  assert.equal(q.queue.rate, 1);
  const cast = state(casting);
  const resolved = state(burnt);
  q.push(cast, 0);
  q.push(resolved, 0);
  assert.equal(q.take(0), 700);
  // 100 ms in, the player answers: 600 ms were left, now 200.
  q.hurry(100);
  assert.equal(q.queue.rate, FAST_RATE);
  assert.equal(q.queue.holdUntil, 300);
  const before = q.states().length;
  const wait = q.take(300);
  assert.equal(q.states().length, before + 1);
  // The resolution that was waiting plays fast too; what arrives after it does not.
  const plain = planBeats(casting, burnt, "a").hold;
  assert.ok(Math.abs((wait ?? 0) - plain / FAST_RATE) < 0.001);
  q.take(300 + plain);
  q.push(state({ ...burnt, stack: [{ ...theirSpell, targets: [] }] }), 2000);
  assert.equal(q.take(2000), 700);
  assert.equal(q.queue.rate, 1);
});

test("idle and settled: a beat on show is neither; a settled beat with more waiting is not idle", () => {
  const q = driver();
  const first = state(quiet);
  q.push(first, 0);
  q.take(0);
  assert.equal(isIdle(q.queue, 0), true);
  q.push(state(casting), 0);
  assert.equal(isIdle(q.queue, 0), false);
  q.take(0);
  assert.equal(isSettled(q.queue, 699), false);
  assert.equal(isSettled(q.queue, 700), true);
  assert.equal(isIdle(q.queue, 700), true);
  q.push(state(burnt), 700);
  assert.equal(isSettled(q.queue, 700), true);
  assert.equal(isIdle(q.queue, 700), false);
});

test("while the stage is blocked no snapshot is handed over; released, the next waits for the view to arrive", () => {
  const q = driver();
  const first = state(quiet);
  q.push(first, 0);
  q.take(0);
  q.set(block(q.queue));
  q.push(state(casting), 0);
  q.push({ t: "prompt", prompt: null }, 0);
  q.take(1000);
  assert.deepEqual(q.states(), [first.seq]);
  q.set(release(q.queue, 1000, 300));
  q.take(1299);
  assert.deepEqual(q.states(), [first.seq]);
  q.take(1300);
  assert.equal(q.states().length, 2);
});

test("a hello drops the snapshots and questions that waited and plays nothing across the reconnect", () => {
  const q = driver();
  const first = state(quiet);
  q.push(first, 0);
  q.take(0);
  q.push(state(casting), 0);
  q.take(0);
  const stale = state(burnt);
  q.push(stale, 10);
  q.push({ t: "log", seq: 7, text: "kept" }, 10);
  q.push({ t: "hello", protocol: 1, you: "a" }, 20);
  const fresh = state(burnt);
  q.push(fresh, 20);
  const wait = q.take(20);
  assert.ok(!q.states().includes(stale.seq));
  assert.deepEqual(q.shown.slice(-3).map((message) => message.t), ["log", "hello", "state"]);
  // Shown at once, and with no beat of its own: it is read against nothing.
  assert.equal(wait, null);
});

test("reduced motion keeps the order with a short beat; a hidden tab holds nothing", () => {
  const calm = driver({ you: "a", pace: 1.6, calm: true });
  calm.push(state(quiet), 0);
  calm.take(0);
  calm.push(state(casting), 0);
  assert.equal(calm.take(0), 300 * 1.6);
  const hidden = driver({ you: "a", pace: 1.6, instant: true });
  hidden.push(state(quiet), 0);
  hidden.take(0);
  hidden.push(state(casting), 0);
  hidden.push(state(burnt), 0);
  assert.equal(hidden.take(0), null);
  hidden.take(0);
  assert.equal(hidden.states().length, 3);
});

// ---- Speed ----

test("speed: fast is today's durations, normal about 1.6 times, slow about 2.4; anything unreadable is normal", () => {
  assert.equal(paceOf("fast"), 1);
  assert.equal(paceOf("normal"), 1.6);
  assert.equal(paceOf("slow"), 2.4);
  assert.equal(DEFAULT_SPEED, "normal");
  assert.equal(loadSpeed(null), "normal");
  assert.equal(loadSpeed("quick"), "normal");
  for (const speed of ["slow", "normal", "fast"] as const) assert.equal(loadSpeed(storeSpeed(speed)), speed);
  assert.equal(nextSpeed("slow"), "normal");
  assert.equal(nextSpeed("fast"), "slow");
  assert.deepEqual(Object.keys(SPEED_FACTOR).sort(), ["fast", "normal", "slow"]);
});

test("the effects' durations follow the speed; what answers the pointer does not", () => {
  const slow = paceFx(FX_DEFAULTS, 2.4);
  assert.equal(slow.play.ms, FX_DEFAULTS.play.ms * 2.4);
  assert.equal(slow.tap.ms, FX_DEFAULTS.tap.ms * 2.4);
  assert.equal(slow.draw.ms, FX_DEFAULTS.draw.ms * 2.4);
  assert.equal(slow.bolt.ms, FX_DEFAULTS.bolt.ms * 2.4);
  assert.equal(slow.destroy.ms, FX_DEFAULTS.destroy.ms * 2.4);
  assert.equal(slow.exile.ms, FX_DEFAULTS.exile.ms * 2.4);
  assert.equal(slow.react.wipeMs, FX_DEFAULTS.react.wipeMs * 2.4);
  assert.equal(slow.stack.ms, FX_DEFAULTS.stack.ms * 2.4);
  assert.equal(slow.hover.ms, FX_DEFAULTS.hover.ms);
  assert.equal(slow.inspect.ms, FX_DEFAULTS.inspect.ms);
  // Fast is the settings as they are, the same object: nothing downstream sees a change.
  assert.equal(paceFx(FX_DEFAULTS, 1), FX_DEFAULTS);
  assert.equal(FX_DEFAULTS.play.ms, 630);
});

// ---- Hits and banners ----

test("a hit lands harder the more it dealt, within bounds; a lethal one is never light", () => {
  assert.ok(hitStrength(1) < hitStrength(3));
  assert.ok(hitStrength(3) < hitStrength(6));
  assert.equal(hitStrength(3), 1);
  assert.equal(hitStrength(40), 1.5);
  assert.ok(hitStrength(1, true) >= 1.1);
  assert.equal(hitStrength(Number.NaN), hitStrength(1));
});

test("a damage number is a whole amount with a real minus sign", () => {
  assert.equal(damageText(3), "\u22123");
  assert.equal(damageText(0), null);
  assert.equal(damageText(0.4), null);
});

test("banners wait their turn; a long line keeps the one on show and the newest; waiting ones shorten the stay", () => {
  assert.deepEqual(queueBanners(["a"], ["b", "c"]), ["a", "b", "c"]);
  assert.deepEqual(queueBanners(["a", "b", "c"], ["d", "e", "f"]), ["a", "d", "e", "f"]);
  const line = ["a"];
  assert.equal(queueBanners(line, []), line);
  assert.equal(bannerMs(2200, 0, 1), 2200);
  assert.equal(bannerMs(2200, 0, 1.6), 3520);
  assert.ok(bannerMs(2200, 1, 1) < 2200);
  assert.ok(bannerMs(2200, 3, 1) < bannerMs(2200, 1, 1));
  assert.equal(bannerMs(700, 3, 1), 600);
});
