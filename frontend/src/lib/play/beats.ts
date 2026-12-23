/*
 * The beat queue: what stands between the messages a game sends and what the table shows.
 *
 * A game sends whole snapshots, sometimes several in one tick. Shown as they come, each replaces the last before its
 * effects could play, and a snapshot that never reached the stage takes the cause of what followed with it (who dealt
 * the combat damage). The queue hands the table one snapshot at a time, in order, and holds the next until the beats
 * of the one on show have had a readable minimum time. Everything that is not a snapshot (the question, the log) is
 * handed over in the order it came, right after the snapshot it followed, so the table never shows a question about a
 * board it has not drawn yet.
 *
 * The queue never touches what the table SENDS: an answer goes to the game at once. A refusal ("error") comes back at
 * once too, past the queue.
 *
 * Catching up. When the player answers something, or when more than BACKLOG_LIMIT snapshots wait, what is waiting
 * plays FAST_RATE times as fast, and a snapshot that only changed the step, tapped something or drew a card (ambient)
 * is left out: its changes are in the next one. A snapshot with damage, a death or a life change is never left out.
 *
 * Pure: the clock is a number the caller passes (milliseconds, any origin). components/play/table/useBeats.ts drives
 * it with timers; tested in beats.test.ts.
 */

import { indexState, matchMoves } from "./diff.ts";
import { detectFx, type FxEvent } from "./fxEvents.ts";
import type { ObjectId, SeatId, ServerMessage, TableState } from "./protocol.ts";

// ---- The beats of one snapshot ----

export type BeatKind = "cast" | "ability" | "attackers" | "blockers" | "resolve" | "damage" | "combatDamage" | "deaths" | "wipe" | "arrivals" | "life" | "ambient";

/**
 * The least time each beat stays readable before the next snapshot may show, at the Fast speed (lib/play/pace.ts
 * stretches them). The time is there to read what OTHERS did: what the player did themselves (their cast, their land,
 * their attackers and blockers) holds nothing, so the question that follows their own action is never kept waiting
 * by it. What a resolution does (hits, deaths) is read whoever's it was.
 */
export const BEAT_MS: Record<BeatKind, number> = {
  cast: 700,
  ability: 400,
  attackers: 500,
  blockers: 500,
  resolve: 350,
  damage: 350,
  combatDamage: 500,
  deaths: 600,
  wipe: 1400,
  arrivals: 450,
  life: 0,
  ambient: 0,
};

/** Combat groups deal their damage one after another, this far apart. */
export const COMBAT_STAGGER_MS = 120;
/** A death caused by a blow starts this long after the beat of the blow began (the blow has to arrive). */
export const STRUCK_DEATH_MS = 300;
/** How much faster the waiting beats play while catching up. */
export const FAST_RATE = 3;
/** More snapshots waiting than this, and the queue catches up. */
export const BACKLOG_LIMIT = 3;
/** With reduced motion nothing moves: a beat is only the time to read the change. */
export const CALM_BEAT_MS = 300;

export interface Beat {
  kind: BeatKind;
  /** Milliseconds after the snapshot shows, at Fast. */
  at: number;
  ms: number;
}

export interface BeatPlan {
  beats: Beat[];
  /** How long the snapshot holds the stage, at Fast: the end of its last beat. */
  hold: number;
  /** It carries damage, a death or a life change: never left out. */
  vital: boolean;
  /** Nothing in it but a step change, taps and draws: it can be left out while catching up. */
  ambient: boolean;
  /** When the stage starts each part, in milliseconds after the snapshot shows, at Fast. */
  starts: {
    /** Damage from a spell or ability, and damage with no source. */
    hits: number;
    /** Combat group 0; group `g` starts COMBAT_STAGGER_MS * its place among the groups that deal damage later. */
    combat: number;
    /** Deaths no blow is on its way to. */
    deaths: number;
    /** Permanents that arrive from anywhere but the stack. */
    arrivals: number;
  };
  /** The combat groups that deal damage in this snapshot, in order: a group's place here is its turn to strike. */
  groups: number[];
}

const NO_PLAN: BeatPlan = { beats: [], hold: 0, vital: false, ambient: true, starts: { hits: 0, combat: 0, deaths: 0, arrivals: 0 }, groups: [] };

const attackersOf = (state: TableState) => new Set(state.combat.map((group) => group.attacker));
const blockersOf = (state: TableState) => new Set(state.combat.flatMap((group) => group.blockers));

/** Whether a card leaving the battlefield reads as a death (it is destroyed where it lies) rather than a move. */
const isDeath = (event: Extract<FxEvent, { kind: "leave" }>) => event.where === "graveyard" || event.where === "exile" || event.where === "command" || (event.where === "gone" && event.token);

/**
 * The beats of a snapshot, from the events between it and the one on show (fxEvents.detectFx) and the two snapshots
 * themselves. They play in the order things happen in the game: a cast, the declaration of attackers or blockers, a
 * resolution with its hits, combat damage group by group, deaths, arrivals.
 */
export function planFromEvents(events: readonly FxEvent[], before: TableState | null, after: TableState, you: SeatId | null): BeatPlan {
  if (!before || before.stage !== "playing" || after.stage !== "playing") return NO_PLAN;
  const beats: Beat[] = [];
  let t = 0;
  let vital = false;

  // A cast: another player's spell is read; an ability is shorter; the player's own needs no wait.
  let cast = 0;
  for (const event of events) {
    if (event.kind !== "cast") continue;
    const kind: BeatKind = event.ability ? "ability" : "cast";
    const ms = event.seat === you ? 0 : BEAT_MS[kind];
    if (ms > cast) cast = ms;
    beats.push({ kind, at: t, ms });
  }
  t += cast;

  // Combat declared: creatures that attack or block now and did not in the snapshot on show.
  const controller = new Map<ObjectId, SeatId>();
  for (const seat of after.seats) for (const object of seat.battlefield) controller.set(object.id, seat.id);
  const others = (ids: ObjectId[]) => ids.some((id) => controller.get(id) !== you);
  const attackedBefore = attackersOf(before);
  const blockedBefore = blockersOf(before);
  const attacking = [...attackersOf(after)].filter((id) => !attackedBefore.has(id));
  if (attacking.length > 0) {
    const ms = others(attacking) ? BEAT_MS.attackers : 0;
    beats.push({ kind: "attackers", at: t, ms });
    t += ms;
  }
  const blocking = [...blockersOf(after)].filter((id) => !blockedBefore.has(id));
  if (blocking.length > 0) {
    const ms = others(blocking) ? BEAT_MS.blockers : 0;
    beats.push({ kind: "blockers", at: t, ms });
    t += ms;
  }

  // A resolution and what it hit. A permanent that resolves comes down in this same beat.
  const damage = events.filter((event): event is Extract<FxEvent, { kind: "damage" }> => event.kind === "damage");
  const spellHits = damage.filter((event) => !event.combat);
  const resolved = events.some((event) => event.kind === "resolve");
  const lands = events.filter((event): event is Extract<FxEvent, { kind: "land" }> => event.kind === "land");
  const fromStack = lands.filter((event) => event.from === "stack");
  const hitsAt = t;
  if (resolved) {
    const ms = Math.max(BEAT_MS.resolve, fromStack.some((event) => event.seat !== you) ? BEAT_MS.arrivals : 0);
    beats.push({ kind: "resolve", at: t, ms });
    t += ms;
  } else if (spellHits.length > 0) {
    beats.push({ kind: "damage", at: t, ms: BEAT_MS.damage });
    t += BEAT_MS.damage;
  }

  // Combat damage: one group after another.
  const groups = [...new Set(damage.filter((event) => event.combat).map((event) => event.group ?? 0))].sort((a, b) => a - b);
  const combatAt = t;
  if (groups.length > 0) {
    groups.forEach((_, place) => beats.push({ kind: "combatDamage", at: t + place * COMBAT_STAGGER_MS, ms: BEAT_MS.combatDamage }));
    t += BEAT_MS.combatDamage + (groups.length - 1) * COMBAT_STAGGER_MS;
  }
  if (damage.length > 0) vital = true;

  // Deaths. One a blow is on its way to starts with the blow; the others after the hits.
  const struck = new Set<ObjectId>(damage.filter((event) => event.lethal && !event.seat).map((event) => event.target));
  const deaths = events.filter((event): event is Extract<FxEvent, { kind: "leave" }> => event.kind === "leave" && isDeath(event));
  const wiped = events.some((event) => event.kind === "wipe");
  const deathsAt = t;
  if (deaths.length > 0) {
    vital = true;
    const kind: BeatKind = wiped ? "wipe" : "deaths";
    const free = deaths.some((event) => !struck.has(event.id));
    const blowAt = Math.min(hitsAt, combatAt) + STRUCK_DEATH_MS;
    const at = free ? t : Math.min(t, blowAt);
    beats.push({ kind, at, ms: BEAT_MS[kind] });
    t = Math.max(t, at + BEAT_MS[kind]);
  }

  // Arrivals from anywhere but the stack (a land played, a token made, a creature returned), and a permanent that
  // left without dying (returned to a hand): a card changing place.
  const arrivalsAt = t;
  const moved = events.some((event) => event.kind === "leave" && !isDeath(event));
  const arrived = lands.filter((event) => resolved ? event.from !== "stack" : true);
  if (arrived.length > 0 || moved) {
    const ms = moved || arrived.some((event) => event.seat !== you) ? BEAT_MS.arrivals : 0;
    beats.push({ kind: "arrivals", at: t, ms });
    t += ms;
  }

  // A life total that moved, or a player who lost, with or without damage behind it.
  const lifeMoved = after.seats.some((seat) => {
    const old = before.seats.find((one) => one.id === seat.id);
    return !!old && (old.life !== seat.life || old.lost !== seat.lost);
  });
  if (lifeMoved) {
    vital = true;
    if (damage.every((event) => !event.seat)) beats.push({ kind: "life", at: 0, ms: BEAT_MS.life });
  }

  if (beats.length === 0) beats.push({ kind: "ambient", at: 0, ms: BEAT_MS.ambient });
  const ambient = !vital && beats.every((beat) => beat.kind === "ambient");
  return { beats, hold: t, vital, ambient, starts: { hits: hitsAt, combat: combatAt, deaths: deathsAt, arrivals: arrivalsAt }, groups };
}

/** The beats of `after`, shown when `before` is on show. */
export function planBeats(before: TableState | null, after: TableState, you: SeatId | null): BeatPlan {
  if (!before || before.stage !== "playing" || after.stage !== "playing") return NO_PLAN;
  const was = indexState(before);
  const now = indexState(after);
  return planFromEvents(detectFx(before, after, was, now, matchMoves(was, now)), before, after, you);
}

/** When a combat group's damage starts, in milliseconds after the snapshot shows, at Fast. */
export function groupStart(plan: BeatPlan, group: number | undefined): number {
  const place = Math.max(0, plan.groups.indexOf(group ?? 0));
  return plan.starts.combat + place * COMBAT_STAGGER_MS;
}

/**
 * How hard a hit lands, from how much it dealt: 1 is a blow of three, a scratch is lighter, a heavy blow up to half as
 * strong again. A lethal blow is never light, whatever the snapshot could tell of its amount.
 */
export function hitStrength(amount: number, lethal = false): number {
  const real = Number.isFinite(amount) && amount > 0 ? amount : 1;
  const strength = Math.min(1.5, 0.55 + 0.15 * real);
  return lethal ? Math.max(1.1, strength) : strength;
}

/** A damage number as the table writes one: a minus sign (not a hyphen) and the whole amount. Null when there is none to write. */
export function damageText(amount: number): string | null {
  const whole = Math.round(amount);
  return Number.isFinite(whole) && whole >= 1 ? `\u2212${whole}` : null;
}

// ---- Banners ----

/** How many banners may wait behind the one on show: older ones are dropped, the game has moved on. */
export const BANNER_BACKLOG = 3;

/** Adds banners to the line, keeping the one on show (the first) and the newest behind it. */
export function queueBanners<T>(line: readonly T[], more: readonly T[]): T[] {
  if (more.length === 0) return line as T[];
  const next = [...line, ...more];
  if (next.length <= BANNER_BACKLOG + 1) return next;
  return [next[0], ...next.slice(-BANNER_BACKLOG)];
}

/** How long a banner stays: `base` at the player's speed, shorter while others wait behind it. Never under a readable beat. */
export function bannerMs(base: number, waiting: number, pace: number): number {
  const share = waiting <= 0 ? 1 : waiting === 1 ? 0.7 : 0.5;
  return Math.max(600, Math.round(base * pace * share));
}

// ---- The queue ----

export interface BeatQueue {
  /** What has arrived and not been handed over, in order. */
  items: ServerMessage[];
  /** The snapshot on show: the next one's beats are read against it. */
  shown: TableState | null;
  /** No snapshot is handed over before this time. */
  holdUntil: number;
  /** A snapshot was handed over and the table has not said it drew it: the next waits, so none is replaced unseen. */
  awaiting: TableState | null;
  /** Catching up: everything up to and including this item plays fast. */
  fastThrough: ServerMessage | null;
  /** How fast the beat on show plays: 1, or FAST_RATE while catching up. */
  rate: number;
  /** Something else has the stage (the view is about to move): no snapshot is handed over meanwhile. */
  blocked: boolean;
}

export const emptyQueue: BeatQueue = { items: [], shown: null, holdUntil: 0, awaiting: null, fastThrough: null, rate: 1, blocked: false };

export interface QueueOptions {
  you: SeatId | null;
  /** The speed multiplier (lib/play/pace.ts): 1 is Fast. */
  pace: number;
  /** Reduced motion. */
  calm?: boolean;
  /** Nobody is watching (the tab is hidden): nothing is held. */
  instant?: boolean;
}

const isState = (message: ServerMessage): message is Extract<ServerMessage, { t: "state" }> => message.t === "state";

const lastState = (items: readonly ServerMessage[]): ServerMessage | null => {
  for (let i = items.length - 1; i >= 0; i -= 1) if (isState(items[i])) return items[i];
  return null;
};

/** How many snapshots wait. */
export function backlog(queue: BeatQueue): number {
  return queue.items.filter(isState).length;
}

/** The beat on show has had its time (whatever waits behind it). */
export function isSettled(queue: BeatQueue, now: number): boolean {
  return !queue.awaiting && now >= queue.holdUntil;
}

/** Nothing waits and the beat on show has had its time: the table is showing the game as it is. */
export function isIdle(queue: BeatQueue, now: number): boolean {
  return isSettled(queue, now) && backlog(queue) === 0;
}

/**
 * A message arrived. `out` is what goes to the table at once, past the queue: a refusal of the player's answer. A
 * hello (the link came back) drops the snapshots and questions that waited: the ones that follow replace them, and
 * nothing plays across a reconnect.
 */
export function push(queue: BeatQueue, message: ServerMessage, now: number): { queue: BeatQueue; out: ServerMessage[] } {
  if (message.t === "error") return { queue, out: [message] };
  if (message.t === "hello") {
    const kept = queue.items.filter((item) => item.t !== "state" && item.t !== "prompt");
    return { queue: { ...queue, items: [...kept, message], shown: null, holdUntil: now, awaiting: null, fastThrough: null, rate: 1 }, out: [] };
  }
  const items = [...queue.items, message];
  let fastThrough = queue.fastThrough;
  if (isState(message) && items.filter(isState).length > BACKLOG_LIMIT) fastThrough = message;
  return { queue: { ...queue, items, fastThrough }, out: [] };
}

/** The player did something: what waits plays fast, and the beat on show is cut to what is left of it at that rate. */
export function hurry(queue: BeatQueue, now: number): BeatQueue {
  const last = lastState(queue.items);
  const left = queue.holdUntil - now;
  if (!last && left <= 0) return queue;
  const holdUntil = left > 0 && queue.rate < FAST_RATE ? now + left / FAST_RATE : queue.holdUntil;
  return { ...queue, holdUntil, rate: left > 0 ? FAST_RATE : queue.rate, fastThrough: last ?? queue.fastThrough };
}

/** The table drew the snapshot it was handed. */
export function acked(queue: BeatQueue, state: TableState | null): BeatQueue {
  return queue.awaiting && (state === null || state === queue.awaiting) ? { ...queue, awaiting: null } : queue;
}

/** Something else takes the stage (the view moves): no snapshot until release(). */
export function block(queue: BeatQueue): BeatQueue {
  return queue.blocked ? queue : { ...queue, blocked: true };
}

/** The stage is free again; the next snapshot waits `holdMs` more (the view has to arrive first). */
export function release(queue: BeatQueue, now: number, holdMs = 0): BeatQueue {
  if (!queue.blocked && holdMs <= 0) return queue;
  return { ...queue, blocked: false, holdUntil: Math.max(queue.holdUntil, now + holdMs) };
}

/** Whether the snapshot at `at` can be left out: only log lines stand between it and the next snapshot. */
function canSkip(items: readonly ServerMessage[], at: number): boolean {
  for (let i = at + 1; i < items.length; i += 1) {
    if (isState(items[i])) return true;
    if (items[i].t !== "log") return false;
  }
  return false;
}

export interface Taken {
  queue: BeatQueue;
  /** What the table is handed now, in order: at most one snapshot. */
  out: ServerMessage[];
  /** The beats of the snapshot handed over, if one was. */
  plan: BeatPlan | null;
  /** Milliseconds until take() has something more to do; null when it waits on something else (a message, an ack). */
  wait: number | null;
}

/**
 * What the table is shown now. Hands over everything up to and including the next snapshot when its time has come, and
 * what follows that snapshot up to the one after. Call it again after `wait`, after acked(), and after every push().
 */
export function take(queue: BeatQueue, now: number, options: QueueOptions): Taken {
  const items = [...queue.items];
  const out: ServerMessage[] = [];
  let { shown, holdUntil, awaiting, fastThrough, rate } = queue;
  let plan: BeatPlan | null = null;
  let released = false;

  // The beat on show is over: back to the plain rate.
  if (!awaiting && now >= holdUntil && rate !== 1 && !fastThrough) rate = 1;

  while (items.length > 0) {
    const head = items[0];
    if (!isState(head)) {
      out.push(items.shift()!);
      continue;
    }
    if (released || awaiting || queue.blocked || now < holdUntil) break;
    const fast = fastThrough !== null;
    const next = planBeats(shown, head.state, options.you);
    if (fast && next.ambient && canSkip(items, 0)) {
      // Left out: the next snapshot carries its changes, read against the one still on show.
      items.shift();
      if (head === fastThrough) fastThrough = null;
      continue;
    }
    items.shift();
    out.push(head);
    plan = next;
    released = true;
    rate = fast ? FAST_RATE : 1;
    const base = options.calm ? Math.min(next.hold, CALM_BEAT_MS) : next.hold;
    holdUntil = now + (options.instant ? 0 : (base * options.pace) / rate);
    shown = head.state;
    awaiting = head.state;
    if (head === fastThrough) fastThrough = null;
  }

  const next: BeatQueue = { ...queue, items, shown, holdUntil, awaiting, fastThrough, rate };
  const wait = !awaiting && now < holdUntil ? holdUntil - now : null;
  return { queue: next, out, plan, wait };
}
