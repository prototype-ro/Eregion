/*
 * The mock engine: a small, deterministic game that speaks docs/play/protocol.md and nothing else, so the table can be
 * built and tested before a real engine is wired in. It is not a rules engine. It knows turns, lands, a handful of
 * real cards, combat with one blocker rule (flying), life, commander damage and losing, and it asks the local seat
 * every prompt kind in the protocol. The other seats are played by a fixed script.
 *
 * Everything here is synchronous and pure (no timers, no DOM): feed it client messages, get server messages back.
 * lib/play/mockAdapter.ts adds the pacing.
 *
 * What it implements of each card's text:
 *   lands and Sol Ring tap for mana; Lightning Bolt, Blaze, Abrade, Electrolyze and Counterspell do what they say;
 *   Champion of Wits asks its "may" (no eternalize); Gamble searches the library; Fact or Fiction offers two piles
 *   (the opponent's split is scripted); the two Hondens trigger at upkeep; creatures have power,
 *   toughness, flying and haste. Commander abilities, Bonesplitter's equip and Shivan Dragon's firebreathing are
 *   printed on the card but do nothing here.
 */

import { canPay, formatCost, helpsPay, isPaid, maxX, parseCost, payOne, type Cost } from "./cost.ts";
import { MOCK_CARDS, MOCK_COMMANDERS, mockCard } from "./mockCards.ts";
import { samplePlaymat, sampleProxy, sampleSleeve } from "./sampleLooks.ts";
import { annotateManual, type MockManualLevel } from "./mockManual.ts";
import type { Answer, ClientMessage, CombatGroup, GameObject, ManaColor, ManualAction, ManualKey, ManualStatus, SeatManualKey, ObjectId, PassUntil, Phase, Prompt, PromptBody, PromptFlow, Seat, SeatId, ServerMessage, TableState } from "./protocol.ts";

export interface MockOptions {
  /** 2 to 8. */
  seats: number;
  seed?: number;
  /** "developed" opens on a table already in play, so every zone has something in it. "fresh" starts on turn one. */
  setup?: "developed" | "fresh";
  /** Extra permanents for every seat on a developed table, to try a crowded board. */
  crowd?: number;
  /**
   * After the local seat casts a spell it gets priority with that spell on the stack, as a real engine gives it, so
   * spells can be answered with spells and the stack grows. Off, a spell resolves as soon as it is paid for.
   */
  respond?: boolean;
  /** The local seat's name. */
  youName?: string;
  /** The local seat's own sleeve and playmat, in place of the sample ones. */
  youLook?: { sleeve: string | null; playmat: string | null };
  /** Manual mode: the table's rule level (absent: strict, nothing by hand). The other players allow everything asked of them, except the third seat, who refuses. */
  manual?: MockManualLevel;
}

type Reply = { answer: Answer } | { cancel: true };
type Zone = "library" | "hand" | "battlefield" | "graveyard" | "exile" | "command";
type Flow<T = void> = Generator<Prompt | null, T, Reply | undefined>;

interface SeatModel {
  id: SeatId;
  name: string;
  lost: boolean;
  life: number;
  counters: Record<string, number>;
  commanderDamage: Record<string, number>;
  pool: Record<ManaColor, number>;
  sleeve: string | null;
  playmat: string | null;
  library: GameObject[];
  hand: GameObject[];
  battlefield: GameObject[];
  graveyard: GameObject[];
  exile: GameObject[];
  command: GameObject[];
  landPlayed: boolean;
  commanderCasts: number;
}

/** Thrown through the game's flow when the local seat is out of it (lost or conceded) while being asked something. */
const OUT = Symbol("local seat is out");
/** Thrown when the game ends, to unwind whatever was in progress. */
const OVER = Symbol("game over");

const OPPONENT_NAMES = ["Mirel", "Thane", "Orla", "Bexley", "Iven", "Sunniva", "Kato"];
const START_LIFE = 40;
const COMMANDER_LETHAL = 21;
const TURN_LIMIT = 400;

const OPPONENT_DECK: [string, number][] = [
  ["Island", 13],
  ["Mountain", 13],
  ["Sol Ring", 2],
  ["Bonesplitter", 2],
  ["Lightning Bolt", 4],
  ["Raging Goblin", 4],
  ["Goblin Piker", 4],
  ["Wind Drake", 4],
  ["Hill Giant", 4],
  ["Air Elemental", 3],
  ["Shivan Dragon", 2],
];
const YOUR_EXTRAS: [string, number][] = [
  ["Abrade", 2],
  ["Blaze", 2],
  ["Electrolyze", 2],
  ["Counterspell", 2],
  ["Champion of Wits", 2],
  ["Honden of Seeing Winds", 1],
  ["Honden of Infinite Rage", 1],
  ["Gamble", 1],
  ["Fact or Fiction", 1],
];

/** A small seeded generator, so the same options always give the same game. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const emptyPool = (): Record<ManaColor, number> => ({ W: 0, U: 0, B: 0, R: 0, G: 0, C: 0 });
const isType = (object: GameObject, type: string) => object.typeLine.includes(type);
const isLand = (object: GameObject) => isType(object, "Land");
const isCreature = (object: GameObject) => isType(object, "Creature");
const hasKeyword = (object: GameObject, keyword: string) => new RegExp(`(^|\\n|, )${keyword}`, "i").test(object.rulesText);
const strength = (object: GameObject) => Number(object.power ?? 0) || 0;
const toughness = (object: GameObject) => Number(object.toughness ?? 0) || 0;
/** A printed power or toughness as the protocol's base value: null when it is not a number ("*"). */
const printed = (value: string | null) => (value !== null && /^-?\d+$/.test(value) ? value : null);

/** What a permanent adds when tapped for mana, or nothing when it is not a mana source. */
export function produces(object: GameObject): ManaColor[] {
  if (object.name === "Island") return ["U"];
  if (object.name === "Mountain") return ["R"];
  if (object.name === "Sol Ring") return ["C", "C"];
  return [];
}

export class MockGame {
  readonly you: SeatId = "0";
  private readonly random: () => number;
  private readonly seats: SeatModel[] = [];
  private readonly developed: boolean;
  private readonly crowd: number;
  private readonly respond: boolean;
  private stack: GameObject[] = []; // last is the top
  private combat: CombatGroup[] = [];
  /** Pregame until every seat has kept a hand. */
  private playing = false;
  /** The turn number the first turn continues from: a developed table opens a few turns in. */
  private startTurn = 0;
  /** A long pass the local seat asked for, until it runs out or a real decision ends it. */
  /** When the local seat last nudged another (a nudge is taken once every 20 s). */
  private nudgedAt = -Infinity;
  private autoPass: PassUntil | null = null;
  /** Where the long pass was asked for: "next main" means a main phase other than this one. */
  private autoPassFrom = "";
  /** Hold: the local seat asked to be asked at every chance to act. Off again at its own first main phase. */
  private hold = false;
  /** The id of the prompt answered last, for errors about that answer. */
  private answered: string | null = null;
  private turn = 0;
  private phase: Phase = "beginning";
  private step = "Untap";
  private active = 0;
  private priority: SeatId | null = null;
  private actable = new Set<ObjectId>();
  private ids = 0;
  private prompts = 0;
  private stateSeq = 0;
  private readonly manualLevel: MockManualLevel | null;
  private logSeq = 0;
  private lastState = "";
  private out: ServerMessage[] = [];
  private open: Prompt | null = null;
  private over = false;
  private winners: SeatId[] = [];
  private attackedYou = false;
  private readonly flow: Flow;
  private started = false;
  private waiting = false;

  constructor(options: MockOptions) {
    const count = Math.max(2, Math.min(8, Math.floor(options.seats) || 2));
    this.random = mulberry32(options.seed ?? 7);
    this.developed = (options.setup ?? "developed") === "developed";
    this.crowd = options.crowd ?? 0;
    this.respond = options.respond ?? false;
    this.manualLevel = options.manual ?? null;
    for (let index = 0; index < count; index += 1) {
      this.seats.push({
        // The lobby seat number, as the protocol says.
        id: `${index}`,
        name: index === 0 ? (options.youName ?? "Aldis") : OPPONENT_NAMES[index - 1],
        lost: false,
        life: START_LIFE,
        counters: {},
        commanderDamage: {},
        pool: emptyPool(),
        // Varied sample looks, and one seat with none, so the default back and the bare table are on show too.
        sleeve: index === 0 && options.youLook ? options.youLook.sleeve : index % 5 === 3 ? null : sampleSleeve(index),
        playmat: index === 0 && options.youLook ? options.youLook.playmat : index % 5 === 3 ? null : samplePlaymat(index),
        library: [],
        hand: [],
        battlefield: [],
        graveyard: [],
        exile: [],
        command: [],
        landPlayed: false,
        commanderCasts: 0,
      });
    }
    this.deal();
    this.flow = this.main();
  }

  // ---- The outside ----

  /** Opens the game: hello, the first state, the first prompt. */
  start(): ServerMessage[] {
    if (this.started) return this.resync();
    this.started = true;
    this.out.push({ t: "hello", protocol: 1, you: this.you });
    if (this.developed) this.log("Mock table: the game opens a few turns in, so every part of the table has something to show.");
    this.run(undefined);
    return this.flush();
  }

  /** True when the game goes on without a question for the local seat: call `advance()` once the last messages are shown. */
  get wantsAdvance(): boolean {
    return this.waiting && !this.over;
  }

  advance(): ServerMessage[] {
    if (!this.wantsAdvance) return [];
    this.run(undefined);
    return this.flush();
  }

  receive(message: ClientMessage): ServerMessage[] {
    if (!this.started) return [];
    if (message.t === "resync") return this.resync();
    if (this.over) return [];
    // Liveness ("Limits, liveness and lost games"): a beat is answered with a beat. Nobody else sits at the practice
    // table to be nudged, or to nudge: the nudge is refused quietly, as the bridge refuses one it does not take.
    if (message.t === "beat") {
      this.out.push({ t: "beat" });
      return this.flush();
    }
    if (message.t === "nudge") {
      const seat = this.seats.find((one) => one.id === message.seat);
      const now = Date.now();
      // As the bridge: not about oneself, and at most once every 20 s; otherwise everyone reads that it happened.
      if (!seat || seat.id === this.me.id || now - this.nudgedAt < 20_000) this.out.push({ t: "error", code: "nudge_refused", message: !seat || seat.id === this.me.id ? "You cannot nudge that seat." : "You nudged a moment ago. Wait a little." });
      else {
        this.nudgedAt = now;
        this.log(`${this.me.name} nudges ${seat.name}.`, this.me.id);
      }
      return this.flush();
    }
    if (message.t === "undo") {
      this.out.push({ t: "error", code: "undo_refused", message: "There is nothing to undo here." });
      return this.flush();
    }
    if (message.t === "stopPassing") {
      this.autoPass = null;
      return this.flush();
    }
    // An older table's switch: accepted and ignored, as the bridge does. When a seat is asked is decided here.
    if ((message as { t: string }).t === "autoPass") return this.flush();
    // Hold: asked at every chance from now on (the end step of every turn, a stack the seat cannot answer).
    if (message.t === "flow") {
      this.hold = !!message.hold;
      // Turning it on ends a long pass under way; the answer is the state the seat now has.
      if (this.hold) this.autoPass = null;
      this.out.push({ t: "flow", hold: this.hold });
      // Turning it off passes a question that was open only because of it.
      if (!this.hold && this.open?.kind === "priority" && this.open.flow === "held") {
        this.out.push({ t: "prompt", prompt: null });
        this.run({ answer: { kind: "pass" } });
      }
      return this.flush();
    }
    // The practice table never pays by itself, so the switch has nothing to change here.
    if (message.t === "autoPay") return this.flush();
    // Holding priority is the engine's business; the mock always gives priority back after a cast anyway.
    if (message.t === "hold") return this.flush();
    if (message.t === "rollback") {
      this.out.push({ t: "error", code: "rollback_refused", message: "The practice table cannot roll back." });
      return this.flush();
    }
    if (message.t === "concede") {
      const me = this.me;
      if (me.lost) return [];
      this.log(`${me.name} concedes.`, me.id);
      this.out.push({ t: "prompt", prompt: null });
      this.open = null;
      try {
        this.eliminate(me);
      } catch (error) {
        if (error !== OVER) throw error;
        return this.flush();
      }
      this.emit();
      this.run(undefined, true);
      return this.flush();
    }
    // manual: actions by hand (lib/play/mockManual.ts), beside the questions.
    if (message.t === "manual") {
      this.manualAction(message.id ?? `m${this.logSeq}`, message.action);
      return this.flush();
    }
    if (!this.open || message.id !== this.open.id) {
      this.out.push({ t: "error", code: "stale_prompt", message: "That question is no longer open." });
      return this.flush();
    }
    this.out.push({ t: "prompt", prompt: null });
    this.run(message.t === "cancel" ? { cancel: true } : { answer: message.answer });
    return this.flush();
  }

  /** The current snapshot, as the local seat sees it. */
  snapshot(): TableState {
    const view = (object: GameObject) => this.view(object);
    const seats: Seat[] = this.seats.map((seat) => ({
      id: seat.id,
      name: seat.name,
      userId: null,
      connected: true,
      lost: seat.lost,
      life: seat.life,
      counters: { ...seat.counters },
      commanderDamage: { ...seat.commanderDamage },
      manaPool: { ...seat.pool },
      handCount: seat.hand.length,
      libraryCount: seat.library.length,
      sleeve: seat.sleeve,
      playmat: seat.playmat,
      hand: seat.id === this.you ? seat.hand.map(view) : null,
      battlefield: seat.battlefield.map(view),
      graveyard: seat.graveyard.map(view),
      exile: seat.exile.map(view),
      command: seat.command.map(view),
      pregame: this.playing || this.over ? null : (this.pregame.get(seat.id) ?? { state: "deciding" as const, mulligans: 0 }),
    }));
    const state: TableState = {
      stage: this.over ? "over" : this.playing ? "playing" : "pregame",
      turn: this.playing ? this.turn : 0,
      phase: this.playing ? this.phase : null,
      step: this.playing ? this.step : null,
      activeSeat: this.playing ? this.seats[this.active].id : null,
      prioritySeat: this.priority,
      seats,
      stack: [...this.stack].reverse().map(view),
      combat: this.combat.map((group) => ({ ...group, blockers: [...group.blockers] })),
      startingSeat: this.playing ? null : this.seats[this.active].id,
    };
    return this.manualLevel ? annotateManual(state, this.you, this.manualLevel) : state;
  }

  // ---- Manual mode: actions by hand, checked against what the local seat was last shown ----

  private manualAction(id: string, action: ManualAction): void {
    const status = (status: ManualStatus, message?: string): void => void this.out.push(message ? { t: "manual", id, status, message } : { t: "manual", id, status });
    const me = this.me;
    if (action.kind === "roll" || action.kind === "coin") {
      const count = Math.max(1, Math.min(10, action.count ?? 1));
      const sides = action.kind === "coin" ? 2 : Math.max(2, Math.min(1000, action.sides ?? 6));
      const results = Array.from({ length: count }, () => Math.floor(this.random() * sides) + 1).map((n) => (action.kind === "coin" ? (n === 1 ? "heads" : "tails") : String(n)));
      const what = action.kind === "coin" ? (count === 1 ? "flips a coin" : `flips ${count} coins`) : count === 1 ? `rolls a d${sides}` : `rolls ${count}d${sides}`;
      this.log(`${me.name} ${what}: ${results.join(", ")} (manual)`, me.id);
      return status("done");
    }
    if (!this.manualLevel) return status("refused", "This table plays by the rules only: manual actions are off.");
    if (!this.playing || this.over || me.lost) return status("refused", "Manual actions start once the opening hands are kept.");
    const seen = this.snapshot();
    const placed = (objectId: string | undefined) => {
      for (const seat of seen.seats) for (const zone of ["hand", "battlefield", "graveyard", "exile", "command"] as const) {
        const object = seat[zone]?.find((one) => one.id === objectId);
        if (object) return { object, zone };
      }
      return null;
    };
    const need = (objectId: string | undefined, key: ManualKey) => {
      const found = placed(objectId);
      return found && found.object.manual?.includes(key) ? found : null;
    };
    const seatNeed = (seatId: string | undefined, key: SeatManualKey) => seen.seats.find((seat) => seat.id === seatId && seat.manual?.includes(key)) ?? null;
    const ask = new Set<SeatId>();
    const touches = (object: GameObject) => [object.owner, object.controller].forEach((seat) => seat !== this.you && ask.add(seat));
    let apply: () => string;
    switch (action.kind) {
      case "move": {
        const key = (action.to === "battlefield" ? (action.back ? "toBattlefieldBack" : action.faceDown ? "toBattlefieldFaceDown" : "toBattlefield") : `to${action.to[0].toUpperCase()}${action.to.slice(1)}`) as ManualKey;
        const found = need(action.object, key);
        if (!found) return status("refused", "That cannot be done to it here.");
        touches(found.object);
        apply = () => {
          const real = this.find(found.object.id)!;
          const name = real.object.name;
          if (real.object.kind === "token" && !MOCK_CARDS[name]) {
            real.list.splice(real.list.indexOf(real.object), 1);
            return `moves ${name} from ${found.zone} to ${action.to} (manual)`;
          }
          const owner = this.seatOf(real.object.owner)!;
          if (action.to === "libraryTop" || action.to === "libraryBottom") {
            const moved = this.move(real.object, "library", owner);
            if (action.to === "libraryBottom") owner.library.unshift(owner.library.pop()!);
            return `moves ${found.zone === "hand" ? "a card" : name} from ${found.zone} to the ${action.to === "libraryTop" ? "top" : "bottom"} of ${moved.owner === this.you ? "their" : "its owner's"} library (manual)`;
          }
          const moved = this.move(real.object, action.to, owner);
          if (action.to === "battlefield") {
            moved.tapped = !!action.tapped;
            if (action.faceDown) Object.assign(moved, { faceDown: true, power: "2", toughness: "2" });
          }
          return `moves ${name} from ${found.zone} to ${action.to === "battlefield" ? "the battlefield" : `its owner's ${action.to}`} (manual)`;
        };
        break;
      }
      case "tap": {
        const found = need(action.object, action.tapped ? "tap" : "untap");
        if (!found) return status("refused", "That cannot be done to it here.");
        touches(found.object);
        apply = () => {
          this.find(found.object.id)!.object.tapped = action.tapped;
          return `${action.tapped ? "taps" : "untaps"} ${found.object.name || "a face-down permanent"} (manual)`;
        };
        break;
      }
      case "untapAll":
        if (!seatNeed(this.you, "untapAll")) return status("refused", "That cannot be done now.");
        apply = () => {
          me.battlefield.forEach((object) => (object.tapped = false));
          return "untaps everything they control (manual)";
        };
        break;
      case "counters": {
        const delta = Math.trunc(action.delta);
        if (!delta || Math.abs(delta) > 99) return status("refused", "Add or remove 1 to 99 counters.");
        const what = `${Math.abs(delta)} ${action.counter} counter${Math.abs(delta) === 1 ? "" : "s"}`;
        if (action.seat !== undefined) {
          const seat = seatNeed(action.seat, "counters");
          if (!seat) return status("refused", "That cannot be done now.");
          if (seat.id !== this.you) ask.add(seat.id);
          apply = () => {
            const model = this.seatOf(seat.id)!;
            model.counters[action.counter] = Math.max(0, (model.counters[action.counter] ?? 0) + delta);
            if (!model.counters[action.counter]) delete model.counters[action.counter];
            return `${delta > 0 ? "gives" : "removes"} ${what} ${delta > 0 ? "to" : "from"} ${seat.name} (manual)`;
          };
        } else {
          const found = need(action.object, "counters");
          if (!found) return status("refused", "That cannot be done to it here.");
          touches(found.object);
          apply = () => {
            const object = this.find(found.object.id)!.object;
            object.counters[action.counter] = Math.max(0, (object.counters[action.counter] ?? 0) + delta);
            if (!object.counters[action.counter]) delete object.counters[action.counter];
            return `${delta > 0 ? "puts" : "removes"} ${what} ${delta > 0 ? "on" : "from"} ${found.object.name} (manual)`;
          };
        }
        break;
      }
      case "life": {
        const seat = seatNeed(action.seat, "life");
        if (!seat) return status("refused", "That cannot be done now.");
        if (!action.delta || Math.abs(action.delta) > 999) return status("refused", "Change life by 1 to 999.");
        if (seat.id !== this.you) ask.add(seat.id);
        apply = () => {
          this.seatOf(seat.id)!.life += action.delta;
          return `${action.delta > 0 ? `adds ${action.delta} to` : `takes ${-action.delta} from`} ${seat.id === this.you ? "their" : `${seat.name}'s`} life (manual)`;
        };
        break;
      }
      case "pt": {
        const found = need(action.object, "pt");
        if (!found) return status("refused", "That cannot be done to it here.");
        touches(found.object);
        apply = () => {
          const object = this.find(found.object.id)!.object;
          const card = MOCK_CARDS[object.name];
          if (action.mode === "reset") {
            object.power = card?.power ?? object.power;
            object.toughness = card?.toughness ?? object.toughness;
            return `resets the power and toughness of ${object.name} (manual)`;
          }
          const base = (value: string | null) => (value && /^-?\d+$/.test(value) ? Number(value) : 0);
          object.power = String(action.mode === "set" ? (action.power ?? 0) : base(object.power) + (action.power ?? 0));
          object.toughness = String(action.mode === "set" ? (action.toughness ?? 0) : base(object.toughness) + (action.toughness ?? 0));
          return `${action.mode === "set" ? "sets" : "changes"} ${object.name} to ${object.power}/${object.toughness} (manual)`;
        };
        break;
      }
      case "control": {
        const found = need(action.object, "control");
        const to = this.seatOf(action.to);
        if (!found || !to || to.lost || found.object.controller === action.to) return status("refused", "Give it to a player who is in the game.");
        touches(found.object);
        if (action.to !== this.you) ask.add(action.to);
        apply = () => {
          const real = this.find(found.object.id)!;
          real.list.splice(real.list.indexOf(real.object), 1);
          real.object.controller = to.id;
          to.battlefield.push(real.object);
          return `gives control of ${real.object.name} to ${to.name} (manual)`;
        };
        break;
      }
      case "token": {
        const count = Math.max(1, Math.min(20, action.count ?? 1));
        if (action.copyOf) {
          const found = need(action.copyOf, "tokenCopy");
          if (!found) return status("refused", "That cannot be done to it here.");
          apply = () => {
            for (let n = 0; n < count; n += 1) me.battlefield.push({ ...found.object, id: this.newId(), kind: "token", owner: me.id, controller: me.id, tapped: !!action.tapped, counters: {}, damage: 0, attachedTo: null, isCommander: false, canAct: false, manual: undefined });
            return `creates ${count === 1 ? "a token copy" : `${count} token copies`} of ${found.object.name} (manual)`;
          };
        } else {
          if (!seatNeed(this.you, "token") || !action.name) return status("refused", "Name the token (up to 40 letters).");
          const name = action.name;
          apply = () => {
            for (let n = 0; n < count; n += 1) {
              const known = MOCK_CARDS[name];
              const object = known ? this.make(name, me) : this.make("Goblin", me);
              object.kind = "token";
              if (!known) {
                const colours = action.colors ?? "";
                Object.assign(object, { name, typeLine: `Token ${action.types || (action.power !== undefined ? "Creature" : "Artifact")}`, rulesText: "", power: action.power !== undefined ? String(action.power) : null, toughness: action.toughness !== undefined ? String(action.toughness) : null, basePower: null, baseToughness: null, image: null, manaCost: "" });
                if (colours) object.rulesText = "";
              }
              object.tapped = !!action.tapped;
              me.battlefield.push(object);
            }
            return `creates ${count === 1 ? "a" : count} ${name} token${count === 1 ? "" : "s"} (manual)`;
          };
        }
        break;
      }
      case "face": {
        const found = need(action.object, action.down ? "faceDown" : "faceUp");
        if (!found) return status("refused", "That cannot be done to it here.");
        apply = () => {
          const object = this.find(found.object.id)!.object;
          object.faceDown = action.down;
          return `turns ${found.object.name} face ${action.down ? "down" : "up"} (manual)`;
        };
        break;
      }
      case "reveal": {
        const found = need(action.object, "reveal");
        if (!found) return status("refused", "That cannot be done to it here.");
        apply = () => `reveals ${found.object.name} from their hand (manual)`;
        break;
      }
      case "draw":
      case "mill":
      case "scry":
      case "surveil": {
        if (!seatNeed(this.you, action.kind)) return status("refused", "That cannot be done now.");
        const count = Math.max(1, Math.min(20, action.count));
        apply = () => {
          if (action.kind === "draw") this.draw(me, count);
          else if (action.kind === "mill") for (let n = 0; n < count && me.library.length > 0; n += 1) this.move(me.library[me.library.length - 1], "graveyard", me);
          return `${action.kind === "draw" ? "draws" : action.kind === "mill" ? "mills" : action.kind === "scry" ? "scries" : "surveils"} ${count} (manual)`;
        };
        break;
      }
      case "shuffle":
        if (!seatNeed(this.you, "shuffle")) return status("refused", "That cannot be done now.");
        apply = () => {
          this.shuffle(me.library);
          return "shuffles their library (manual)";
        };
        break;
      default:
        return status("refused", "The practice table cannot do that by hand.");
    }
    if (this.manualLevel === "relaxed" && ask.size > 0) {
      const names = [...ask].map((seat) => this.seatOf(seat)?.name ?? "That player");
      status("asking", `Waiting for ${names.join(" and ")} to allow it.`);
      // The practice table's third seat refuses everything asked of it; the others allow.
      const refuser = [...ask].find((seat) => seat === "2");
      if (refuser) return status("denied", `${this.seatOf(refuser)?.name ?? "That player"} did not allow it.`);
    }
    this.log(`${me.name} ${apply()}`, me.id);
    this.emit();
    status("done");
  }

  /** Where each seat is in the mulligans, as every seat sees it. */
  private pregame = new Map<SeatId, { state: "deciding" | "bottom" | "kept"; mulligans: number }>();

  get openPrompt(): Prompt | null {
    return this.open;
  }

  get isOver(): boolean {
    return this.over;
  }

  // ---- Plumbing ----

  /** A copy of an object as the local seat is shown it. */
  private view(object: GameObject): GameObject {
    return { ...object, counters: { ...object.counters }, targets: [...object.targets], image: object.image ? { ...object.image } : null, canAct: this.actable.has(object.id) };
  }

  private get me(): SeatModel {
    return this.seats[0];
  }

  private flush(): ServerMessage[] {
    const out = this.out;
    this.out = [];
    return out;
  }

  private resync(): ServerMessage[] {
    this.out.push({ t: "hello", protocol: 1, you: this.you });
    this.lastState = "";
    this.emit();
    this.out.push({ t: "prompt", prompt: this.open });
    if (this.over) this.out.push({ t: "over", winners: this.winners });
    return this.flush();
  }

  private run(reply: Reply | undefined, thrown = false): void {
    this.waiting = false;
    const result = thrown ? this.flow.throw(OUT) : this.flow.next(reply);
    if (result.done) return;
    if (result.value === null) this.waiting = true;
  }

  private emit(): void {
    const state = this.snapshot();
    const text = JSON.stringify(state);
    if (text === this.lastState) return;
    this.lastState = text;
    this.out.push({ t: "state", seq: (this.stateSeq += 1), state });
  }

  private log(text: string, seat?: SeatId): void {
    this.out.push(seat ? { t: "log", seq: (this.logSeq += 1), text, seat } : { t: "log", seq: (this.logSeq += 1), text });
  }

  /** A refusal of the answer just given: it names that prompt, and the question is then asked again. */
  private error(code: string, message: string): void {
    this.out.push(this.answered ? { t: "error", code, message, prompt: this.answered } : { t: "error", code, message });
  }

  private *ask(body: PromptBody, text: string, source: ObjectId | null = null, cancellable = false): Flow<Reply> {
    if (this.me.lost) throw OUT;
    // A long pass ends as soon as a real decision is needed.
    if (body.kind !== "priority") this.autoPass = null;
    const prompt = { id: `p${(this.prompts += 1)}`, text, source, cancellable, ...body } as Prompt;
    const before = this.priority;
    this.priority = this.you;
    this.emit();
    this.open = prompt;
    this.out.push({ t: "prompt", prompt });
    const reply = yield prompt;
    this.open = null;
    this.answered = prompt.id;
    this.priority = before;
    return reply ?? { cancel: true };
  }

  private newId(): ObjectId {
    return `o${(this.ids += 1)}`;
  }

  private make(name: string, owner: SeatModel, changes: Partial<GameObject> = {}): GameObject {
    const card = mockCard(name);
    return {
      id: this.newId(),
      name: card.name,
      faceDown: false,
      kind: card.token ? "token" : "card",
      typeLine: card.typeLine,
      manaCost: card.manaCost,
      rulesText: card.text,
      power: card.power,
      toughness: card.toughness,
      basePower: printed(card.power),
      baseToughness: printed(card.toughness),
      loyalty: null,
      owner: owner.id,
      controller: owner.id,
      tapped: false,
      summoningSick: false,
      counters: {},
      damage: 0,
      attachedTo: null,
      targets: [],
      isCommander: false,
      image: { setCode: card.setCode, collectorNumber: card.collectorNumber, normal: card.normal, artCrop: card.artCrop, back: null },
      canAct: false,
      ...changes,
    };
  }

  private seatOf(id: SeatId): SeatModel | undefined {
    return this.seats.find((seat) => seat.id === id);
  }

  private living(): SeatModel[] {
    return this.seats.filter((seat) => !seat.lost);
  }

  private find(id: ObjectId): { object: GameObject; list: GameObject[]; seat: SeatModel | null; zone: Zone | "stack" } | null {
    const onStack = this.stack.find((object) => object.id === id);
    if (onStack) return { object: onStack, list: this.stack, seat: null, zone: "stack" };
    for (const seat of this.seats) {
      for (const zone of ["hand", "battlefield", "graveyard", "exile", "command", "library"] as Zone[]) {
        const object = seat[zone].find((candidate) => candidate.id === id);
        if (object) return { object, list: seat[zone], seat, zone };
      }
    }
    return null;
  }

  /** Moves an object to a zone. It gets a new id on the way, as the protocol allows; a commander keeps its own so commander damage stays keyed to it. */
  private move(object: GameObject, to: Zone | "stack", seat?: SeatModel): GameObject {
    const from = this.find(object.id);
    if (from) from.list.splice(from.list.indexOf(object), 1);
    for (const other of this.seats) for (const permanent of other.battlefield) if (permanent.attachedTo === object.id) permanent.attachedTo = null;
    if (!object.isCommander) object.id = this.newId();
    object.tapped = false;
    object.damage = 0;
    object.attachedTo = null;
    object.targets = [];
    object.counters = {};
    object.summoningSick = false;
    const card = mockCard(object.name);
    object.power = card.power;
    object.toughness = card.toughness;
    object.basePower = printed(card.power);
    object.baseToughness = printed(card.toughness);
    object.kind = to === "stack" ? "spell" : card.token ? "token" : "card";
    const owner = seat ?? this.seatOf(object.owner)!;
    if (to === "stack") {
      this.stack.push(object);
    } else {
      if (to === "battlefield") {
        object.controller = owner.id;
        object.summoningSick = isCreature(object) && !hasKeyword(object, "Haste") && !hasKeyword(object, "Flying, haste");
      }
      owner[to].push(object);
    }
    return object;
  }

  private shuffle<T>(list: T[]): T[] {
    for (let index = list.length - 1; index > 0; index -= 1) {
      const other = Math.floor(this.random() * (index + 1));
      [list[index], list[other]] = [list[other], list[index]];
    }
    return list;
  }

  private pick<T>(list: T[]): T {
    return list[Math.floor(this.random() * list.length)];
  }

  private draw(seat: SeatModel, count: number): number {
    let drawn = 0;
    for (let n = 0; n < count; n += 1) {
      const card = seat.library.pop();
      if (!card) break;
      card.id = this.newId();
      seat.hand.push(card);
      drawn += 1;
    }
    return drawn;
  }

  private setStep(phase: Phase, step: string): void {
    if (phase !== this.phase) for (const seat of this.seats) seat.pool = emptyPool();
    this.phase = phase;
    this.step = step;
  }

  // ---- Setting the table ----

  private deal(): void {
    this.seats.forEach((seat, index) => {
      const names: string[] = [];
      for (const [name, count] of OPPONENT_DECK) for (let n = 0; n < count; n += 1) names.push(name);
      if (index === 0) for (const [name, count] of YOUR_EXTRAS) for (let n = 0; n < count; n += 1) names.push(name);
      seat.library = this.shuffle(names.map((name) => this.make(name, seat)));
      seat.command.push(this.make(MOCK_COMMANDERS[index], seat, { isCommander: true }));
    });
    if (this.developed) this.develop();
    else for (const seat of this.seats) this.draw(seat, 7);
  }

  /** Takes a named card out of a seat's library, wherever it is. */
  private take(seat: SeatModel, name: string): GameObject {
    const at = seat.library.findIndex((card) => card.name === name);
    if (at < 0) return this.make(name, seat);
    return seat.library.splice(at, 1)[0];
  }

  private put(seat: SeatModel, name: string, changes: Partial<GameObject> = {}): GameObject {
    const object = Object.assign(this.take(seat, name), changes);
    seat.battlefield.push(object);
    return object;
  }

  private develop(): void {
    const lives = [34, 9, 26, 31, 4, 38, 17, 22];
    const boards: string[][] = [
      [],
      ["Raging Goblin"],
      ["Wind Drake", "Hill Giant"],
      ["Air Elemental", "Goblin Piker", "Goblin Piker"],
      ["Shivan Dragon", "Raging Goblin"],
      ["Hill Giant", "Hill Giant", "Wind Drake"],
      ["Air Elemental", "Bonesplitter"],
      ["Goblin Piker", "Wind Drake", "Raging Goblin"],
    ];
    this.seats.forEach((seat, index) => {
      seat.life = lives[index];
      if (index === 0) {
        for (const name of ["Island", "Island", "Island", "Mountain", "Mountain", "Mountain", "Sol Ring", "Honden of Seeing Winds", "Honden of Infinite Rage"]) this.put(seat, name);
        // Three creatures that are not as printed: one equipped (2/1 with +2/+0), one grown by counters, one shrunk by one.
        const piker = this.put(seat, "Goblin Piker", { power: "4" });
        this.put(seat, "Bonesplitter", { attachedTo: piker.id });
        this.put(seat, "Hill Giant", { power: "2", toughness: "2", counters: { "-1/-1": 1 } });
        // A player's own art in both shapes: a picture that is only art (landscape), and further down a whole-card proxy.
        const drake = this.put(seat, "Wind Drake", { power: "4", toughness: "4", counters: { "+1/+1": 2 } });
        drake.image = { setCode: "custom", collectorNumber: drake.image?.collectorNumber ?? "", normal: samplePlaymat(5, false), artCrop: null, back: null };
        seat.counters.energy = 2;
        for (const name of ["Mountain", "Raging Goblin", "Abrade", "Blaze", "Champion of Wits", "Counterspell", "Lightning Bolt"]) seat.hand.push(this.take(seat, name));
        // The next draws, so the first turn reaches the prompts that need them. The top of the library is the end of the list.
        for (const name of ["Mountain", "Wind Drake", "Island", "Fact or Fiction", "Gamble", "Shivan Dragon", "Island", "Electrolyze"]) seat.library.push(this.take(seat, name));
        seat.graveyard.push(this.take(seat, "Lightning Bolt"), this.take(seat, "Hill Giant"));
        seat.exile.push(this.take(seat, "Air Elemental"));
        return;
      }
      const lands = 3 + (index % 3);
      for (let n = 0; n < lands; n += 1) this.put(seat, n % 2 === 0 ? "Mountain" : "Island", { tapped: index === 3 && n < 2 });
      if (index % 2 === 1) this.put(seat, "Sol Ring");
      for (const name of boards[index]) this.put(seat, name);
      if (index === 1) {
        const commander = seat.command.pop()!;
        commander.image = { setCode: "custom", collectorNumber: commander.image?.collectorNumber ?? "", normal: sampleProxy(5), artCrop: null, back: null };
        seat.battlefield.push(commander);
        seat.commanderCasts = 1;
        this.me.commanderDamage[`${commander.owner}:${commander.name}`] = 6;
        seat.battlefield.push(this.make("Goblin", seat), this.make("Goblin", seat));
        // A face-down creature: its name and picture are hidden from everyone at the table.
        seat.battlefield.push({ ...this.make("Hill Giant", seat), name: "", faceDown: true, typeLine: "", manaCost: "", rulesText: "", power: "2", toughness: "2", basePower: "2", baseToughness: "2", image: null });
      }
      if (index === 2 || this.seats.length === 2) {
        // A token with no picture, so the plain card frame is on the table too.
        // Three alike: they lie in one pile with their count on its tab (lib/play/actions.ts).
        for (let n = 0; n < 3; n += 1) seat.battlefield.push({ ...this.make("Goblin", seat), name: "Treasure", typeLine: "Token Artifact — Treasure", rulesText: "{T}, Sacrifice this token: Add one mana of any color.", power: null, toughness: null, basePower: null, baseToughness: null, image: null });
        seat.counters.poison = 3;
        seat.exile.push(this.take(seat, "Wind Drake"));
      }
      for (let n = 0; n < 1 + (index % 3); n += 1) seat.graveyard.push(seat.library.pop()!);
      this.draw(seat, 3 + (index % 4));
    });
    // A crowded board, for trying the table under load: lands, creatures and other permanents in turn.
    const crowd = Math.max(0, Math.min(40, Math.round(this.crowd)));
    const extras = ["Mountain", "Goblin Piker", "Island", "Hill Giant", "Sol Ring", "Wind Drake", "Mountain", "Raging Goblin", "Honden of Seeing Winds", "Air Elemental", "Island", "Bonesplitter"];
    if (crowd > 0) for (const seat of this.seats) for (let n = 0; n < crowd; n += 1) seat.battlefield.push({ ...this.make(extras[n % extras.length], seat), tapped: n % 4 === 1 });
    this.startTurn = 3;
  }

  // ---- The game ----

  private *main(): Flow {
    try {
      yield* this.mulligans();
    } catch (error) {
      if (error === OVER) return;
      if (error !== OUT) throw error;
    }
    this.playing = true;
    this.turn = this.startTurn;
    while (!this.over) {
      const seat = this.seats[this.active];
      if (!seat.lost) {
        try {
          yield* this.takeTurn(seat);
        } catch (error) {
          if (error === OVER) return;
          if (error !== OUT) throw error;
          this.abandon();
        }
        // With nobody to ask, the game would run to its end in one go: stop after each turn so it can be shown.
        if (this.me.lost && !this.over) yield null;
      }
      this.active = (this.active + 1) % this.seats.length;
    }
  }

  /** Clears what was half done when the local seat dropped out mid-turn. */
  private abandon(): void {
    for (const spell of [...this.stack]) {
      const owner = this.seatOf(spell.owner);
      if (owner && !owner.lost && spell.kind === "spell") this.move(spell, "graveyard");
    }
    this.stack = [];
    this.combat = [];
    this.actable.clear();
    this.emit();
  }

  private *mulligans(): Flow {
    const me = this.me;
    // In a game of three or more the first mulligan is free (CR 103.5c).
    const free = this.seats.length >= 3 ? 1 : 0;
    // The other seats decide by script while this one looks: one keeps at once, and on a fresh table another goes down.
    const unlucky = this.developed ? null : this.seats[Math.min(2, this.seats.length - 1)];
    for (const seat of this.seats.slice(1)) this.pregame.set(seat.id, seat === unlucky ? { state: "deciding", mulligans: 1 } : seat === this.seats[1] ? { state: "kept", mulligans: 0 } : { state: "deciding", mulligans: 0 });
    if (unlucky && unlucky !== this.seats[0]) {
      unlucky.library.push(...unlucky.hand.splice(0));
      this.shuffle(unlucky.library);
      this.log(`${unlucky.name} takes a mulligan.`, unlucky.id);
      this.draw(unlucky, 7);
    }
    let taken = 0;
    for (;;) {
      this.pregame.set(me.id, { state: "deciding", mulligans: taken });
      const bottom = Math.max(0, taken - free);
      const reply = yield* this.ask(
        { kind: "mulligan", handSize: me.hand.length, mulligans: taken, bottomIfKept: bottom, nextFree: taken < free, hand: me.hand.map((card) => card.id) },
        bottom === 0 ? "Keep this hand?" : `Keep this hand? You will put ${bottom} on the bottom.`,
      );
      if ("cancel" in reply || reply.answer.kind !== "mulligan") {
        this.error("bad_answer", "Choose to keep or to mulligan.");
        continue;
      }
      if (reply.answer.keep || taken >= 6) break;
      taken += 1;
      me.library.push(...me.hand.splice(0));
      this.shuffle(me.library);
      this.log(`${me.name} takes a mulligan.`, me.id);
      this.draw(me, 7);
      this.emit();
    }
    const down = Math.max(0, taken - free);
    if (down > 0) {
      this.pregame.set(me.id, { state: "bottom", mulligans: taken });
      for (;;) {
        const reply = yield* this.ask(
          { kind: "pick", min: down, max: down, objects: me.hand.map((card) => card.id), seats: [], optional: false, shown: [], purpose: "mulliganBottom" },
          `Put ${down} ${down === 1 ? "card" : "cards"} from your hand on the bottom of your library.`,
        );
        const ids = "answer" in reply && reply.answer.kind === "pick" ? reply.answer.ids : [];
        const cards = ids.map((id) => me.hand.find((card) => card.id === id)).filter((card): card is GameObject => !!card);
        if (cards.length !== down || new Set(ids).size !== down) {
          this.error("bad_answer", `Choose exactly ${down}.`);
          continue;
        }
        // In the order given: the last one ends at the very bottom.
        for (const card of cards) {
          me.hand.splice(me.hand.indexOf(card), 1);
          card.id = this.newId();
          me.library.unshift(card);
        }
        break;
      }
    }
    this.pregame.set(me.id, { state: "kept", mulligans: taken });
    this.log(`${me.name} keeps ${me.hand.length} cards.`, me.id);
    this.emit();
    // The others finish, one snapshot at a time, so the waiting can be seen.
    for (const seat of this.seats.slice(1)) {
      const was = this.pregame.get(seat.id)!;
      if (was.state === "kept") continue;
      const tail = Math.max(0, was.mulligans - free);
      if (tail > 0) {
        this.pregame.set(seat.id, { state: "bottom", mulligans: was.mulligans });
        this.emit();
        for (let n = 0; n < tail; n += 1) {
          const card = seat.hand.pop()!;
          card.id = this.newId();
          seat.library.unshift(card);
        }
      }
      this.pregame.set(seat.id, { state: "kept", mulligans: was.mulligans });
      this.log(`${seat.name} keeps ${seat.hand.length} cards.`, seat.id);
      this.emit();
    }
    this.log(`${this.seats[this.active].name} goes first.`, this.seats[this.active].id);
  }

  private *takeTurn(seat: SeatModel): Flow {
    if (this.turn >= TURN_LIMIT) this.finish(this.living().sort((a, b) => b.life - a.life).slice(0, 1));
    this.turn += 1;
    // "Until end of turn" has run out; "until my turn" runs out when that turn starts.
    const keeps = this.autoPass === "nextMain" || ((this.autoPass === "myTurn" || this.autoPass === "endStepBeforeMyTurn") && seat !== this.me);
    if (!keeps) this.autoPass = null;
    this.combat = [];
    this.setStep("beginning", "Untap");
    seat.landPlayed = false;
    for (const permanent of seat.battlefield) {
      permanent.tapped = false;
      permanent.summoningSick = false;
    }
    this.priority = null;
    this.log(`Turn ${this.turn}: ${seat.name}.`, seat.id);
    this.emit();

    this.setStep("beginning", "Upkeep");
    yield* this.upkeep(seat);

    this.setStep("beginning", "Draw");
    if (this.draw(seat, 1) > 0) this.log(`${seat.name} draws a card.`, seat.id);
    this.emit();

    this.setStep("main1", "Main");
    if (seat === this.me) {
      // As the bridge does: Hold ends at the seat's own first main phase, and the table is told.
      if (this.hold) {
        this.hold = false;
        this.out.push({ t: "flow", hold: false });
      }
      yield* this.priorityWindow("Your turn. Play your cards, then attack or end the turn.");
    } else yield* this.scriptedMain(seat);

    yield* this.combatFor(seat);

    this.setStep("main2", "Main");
    this.emit();
    if (seat === this.me) yield* this.priorityWindow("After combat. Play your cards, or end the turn.");

    this.setStep("ending", "End");
    for (const other of this.seats) for (const permanent of other.battlefield) permanent.damage = 0;
    this.emit();
    // With Hold on the seat is asked in the end step of every turn: the moment for an instant before the next turn.
    if (this.hold && !this.me.lost) yield* this.priorityWindow(seat === this.me ? "Your end step. Hold is on." : `${seat.name}'s end step. Hold is on.`);
  }

  // ---- Priority and casting, local seat ----

  private availableMana(seat: SeatModel): ManaColor[] {
    const mana: ManaColor[] = [];
    for (const color of Object.keys(seat.pool) as ManaColor[]) for (let n = 0; n < seat.pool[color]; n += 1) mana.push(color);
    for (const permanent of seat.battlefield) if (!permanent.tapped) mana.push(...produces(permanent));
    return mana;
  }

  private fullCost(object: GameObject, seat: SeatModel): Cost {
    const cost = parseCost(object.manaCost);
    if (object.isCommander) cost.generic += 2 * seat.commanderCasts;
    return cost;
  }

  private targetsFor(spec: "any" | "creature" | "artifact" | "spell"): { objects: ObjectId[]; seats: SeatId[] } {
    if (spec === "spell") return { objects: this.stack.filter((object) => object.kind === "spell").map((object) => object.id), seats: [] };
    const permanents = this.living().flatMap((seat) => seat.battlefield);
    if (spec === "artifact") return { objects: permanents.filter((object) => isType(object, "Artifact")).map((object) => object.id), seats: [] };
    const creatures = permanents.filter((object) => isCreature(object) || object.faceDown).map((object) => object.id);
    return spec === "creature" ? { objects: creatures, seats: [] } : { objects: creatures, seats: this.living().map((seat) => seat.id) };
  }

  private hasTargets(name: string): boolean {
    const count = (spec: "any" | "creature" | "artifact" | "spell") => {
      const found = this.targetsFor(spec);
      return found.objects.length + found.seats.length;
    };
    if (name === "Counterspell") return count("spell") > 0;
    if (name === "Abrade") return count("creature") + count("artifact") > 0;
    return true;
  }

  /** True when the long pass under way has reached the window it was passing to. */
  private longPassDone(): boolean {
    switch (this.autoPass) {
      case "stackEmpty":
        return this.stack.length === 0;
      case "endStep":
        return this.phase === "ending" && this.autoPassFrom !== `${this.turn}:ending`;
      case "nextMain":
        return (this.phase === "main1" || this.phase === "main2") && this.autoPassFrom !== `${this.turn}:${this.phase}`;
      case "endStepBeforeMyTurn": {
        if (this.phase !== "ending" || this.autoPassFrom === `${this.turn}:ending`) return false;
        const living = this.living();
        const at = living.indexOf(this.seats[this.active]);
        return at >= 0 && living[(at + 1) % living.length] === this.me;
      }
      default:
        return false;
    }
  }

  /** What the local seat may play or activate right now. */
  private actableNow(): Set<ObjectId> {
    const me = this.me;
    const found = new Set<ObjectId>();
    const mine = this.seats[this.active] === me;
    const sorcerySpeed = mine && this.stack.length === 0 && (this.phase === "main1" || this.phase === "main2");
    const mana = this.availableMana(me);
    for (const card of [...me.hand, ...me.command]) {
      if (isLand(card)) {
        if (sorcerySpeed && !me.landPlayed) found.add(card.id);
        continue;
      }
      if (!isType(card, "Instant") && !sorcerySpeed) continue;
      if (!this.hasTargets(card.name)) continue;
      const cost = this.fullCost(card, me);
      if (cost.x > 0 ? maxX(cost, mana) >= 1 : canPay(cost, mana)) found.add(card.id);
    }
    for (const permanent of me.battlefield) if (!permanent.tapped && produces(permanent).length > 0) found.add(permanent.id);
    return found;
  }

  /** Why the local seat is asked now, as the bridge says it (docs/play/protocol.md). */
  private flowNow(canRespond: boolean): PromptFlow {
    if (this.stack.length > 0) return canRespond ? "respond" : "held";
    const me = this.me;
    if (this.seats[this.active] !== me || (this.phase !== "main1" && this.phase !== "main2")) return "held";
    if (this.phase === "main2") return "afterCombat";
    // With nothing to attack with there is no Attack to offer: End turn only.
    const attackers = me.battlefield.some((permanent) => (isCreature(permanent) || permanent.faceDown) && !permanent.tapped && !permanent.summoningSick);
    return attackers && this.living().some((other) => other !== me) ? "main" : "afterCombat";
  }

  /** `about`: the spell this window is for; when it has left the stack (countered in response) the window is over. */
  private *priorityWindow(text: string, about?: GameObject): Flow {
    for (;;) {
      if (this.me.lost) return;
      if (about && !this.stack.includes(about)) return;
      if (this.longPassDone()) this.autoPass = null;
      if (this.autoPass) return;
      this.actable = this.actableNow();
      // Something to do other than tapping for mana: a mana source the engine lists does not count.
      const canRespond = [...this.actable].some((id) => {
        const found = this.find(id);
        return !!found && !(found.zone === "battlefield" && produces(found.object).length > 0);
      });
      // As the bridge does: a spell or ability the player cannot answer is passed for them, unless Hold is on.
      if (this.stack.length > 0 && !canRespond && !this.hold) {
        this.actable = new Set();
        return;
      }
      // The mock has one priority window a step, so "next step" is a plain pass; the others skip windows to come.
      const passUntil: PassUntil[] = [this.stack.length > 0 ? "stackEmpty" : "nextStep", "endOfTurn", "myTurn", "endStep", "nextMain", "endStepBeforeMyTurn"];
      const reply = yield* this.ask({ kind: "priority", canPass: true, passUntil, canRespond, flow: this.flowNow(canRespond) }, text);
      const allowed = this.actable;
      this.actable = new Set();
      if ("cancel" in reply) continue;
      const answer = reply.answer;
      if (answer.kind === "pass") {
        if (answer.until && !passUntil.includes(answer.until)) {
          this.error("bad_answer", "That pass is not on offer here.");
          continue;
        }
        if (answer.until && answer.until !== "nextStep") {
          this.autoPass = answer.until;
          this.autoPassFrom = `${this.turn}:${this.phase}`;
        }
        return;
      }
      if (answer.kind !== "act" || !allowed.has(answer.object)) {
        this.error("cannot_act", "That cannot be played right now.");
        continue;
      }
      yield* this.act(answer.object);
      this.emit();
    }
  }

  private *act(id: ObjectId): Flow {
    const me = this.me;
    const found = this.find(id);
    if (!found) return;
    const object = found.object;
    if (found.zone === "battlefield") {
      object.tapped = true;
      for (const color of produces(object)) me.pool[color] += 1;
      this.log(`${me.name} taps ${object.name} for mana.`, me.id);
      return;
    }
    if (isLand(object)) {
      me.landPlayed = true;
      this.move(object, "battlefield");
      this.log(`${me.name} plays ${object.name}.`, me.id);
      return;
    }
    yield* this.cast(object, found.zone === "command" ? "command" : "hand");
  }

  private *cast(card: GameObject, from: "hand" | "command"): Flow {
    const me = this.me;
    const name = card.name;
    const cost = this.fullCost(card, me);
    let x = 0;

    if (cost.x > 0) {
      const most = maxX(cost, this.availableMana(me));
      for (;;) {
        const reply = yield* this.ask({ kind: "number", min: 1, max: most }, `Choose the value of X for ${name}.`, card.id, true);
        if ("cancel" in reply) return;
        if (reply.answer.kind === "number" && Number.isInteger(reply.answer.value) && reply.answer.value >= 1 && reply.answer.value <= most) {
          x = reply.answer.value;
          break;
        }
        this.error("bad_answer", `X must be from 1 to ${most}.`);
      }
      cost.generic += x * cost.x;
      cost.x = 0;
    }

    let mode = "";
    if (name === "Abrade") {
      const options = [
        { key: "damage", label: "Abrade deals 3 damage to target creature." },
        { key: "destroy", label: "Destroy target artifact." },
      ];
      for (;;) {
        const reply = yield* this.ask({ kind: "choice", options, min: 1, max: 1 }, "Choose one.", card.id, true);
        if ("cancel" in reply) return;
        const key = reply.answer.kind === "choice" && reply.answer.keys.length === 1 ? reply.answer.keys[0] : "";
        const legal = this.targetsFor(key === "damage" ? "creature" : "artifact");
        if ((key === "damage" || key === "destroy") && legal.objects.length > 0) {
          mode = key;
          break;
        }
        this.error("bad_answer", key ? "There is nothing to target with that." : "Choose one of the two.");
      }
    }

    const spec = name === "Counterspell" ? "spell" : name === "Abrade" ? (mode === "damage" ? "creature" : "artifact") : name === "Lightning Bolt" || name === "Blaze" || name === "Electrolyze" ? "any" : null;
    let targets: (ObjectId | SeatId)[] = [];
    if (spec) {
      const legal = this.targetsFor(spec);
      const most = name === "Electrolyze" ? 2 : 1;
      const what = spec === "spell" ? "a spell" : spec === "any" ? (most === 2 ? "one or two targets" : "any target") : `${spec === "artifact" ? "an" : "a"} ${spec}`;
      for (;;) {
        const reply = yield* this.ask({ kind: "pick", min: 1, max: most, objects: legal.objects, seats: legal.seats, optional: false, shown: [] }, `${name}: choose ${what}.`, card.id, true);
        if ("cancel" in reply) return;
        const ids = reply.answer.kind === "pick" ? reply.answer.ids : [];
        const all = new Set<string>([...legal.objects, ...legal.seats]);
        if (ids.length >= 1 && ids.length <= most && new Set(ids).size === ids.length && ids.every((id) => all.has(id))) {
          targets = ids;
          break;
        }
        this.error("bad_answer", most === 2 ? "Choose one or two of the highlighted targets." : "Choose one of the highlighted targets.");
      }
    }

    let amounts: Record<string, number> = {};
    if (name === "Electrolyze") {
      if (targets.length === 1) amounts = { [targets[0]]: 2 };
      else {
        for (;;) {
          const reply = yield* this.ask({ kind: "distribute", total: 2, among: targets, min: 1 }, "Divide 2 damage among your targets.", card.id, true);
          if ("cancel" in reply) return;
          const given = reply.answer.kind === "distribute" ? reply.answer.amounts : {};
          const sum = targets.reduce((total, id) => total + (given[id] ?? 0), 0);
          if (sum === 2 && targets.every((id) => Number.isInteger(given[id]) && given[id] >= 1)) {
            amounts = given;
            break;
          }
          this.error("bad_answer", "Each target takes at least 1, and the total is 2.");
        }
      }
    }

    const spell = this.move(card, "stack");
    spell.targets = targets;
    this.log(`${me.name} casts ${name}${x > 0 ? ` with X = ${x}` : ""}.`, me.id);
    this.emit();

    if (!(yield* this.pay(cost, spell))) {
      // Backed out while paying: the card goes back where it came from.
      this.move(spell, from);
      this.log(`${me.name} takes ${name} back.`, me.id);
      this.emit();
      return;
    }
    if (from === "command") me.commanderCasts += 1;
    // As in a real game, the caster gets priority back with the spell on the stack, and may answer it with another.
    // With nothing to answer it with, the table passes this by itself.
    if (this.respond) yield* this.priorityWindow(`${name} is on the stack. Respond, or press OK to let it resolve.`, spell);
    yield* this.resolve(spell, { x, mode, amounts });
  }

  /** Asks for mana until the cost is paid. Gives back false, with everything untapped again, when the player backs out. */
  private *pay(cost: Cost, spell: GameObject): Flow<boolean> {
    const me = this.me;
    const tapped: GameObject[] = [];
    const poolBefore = { ...me.pool };
    let left = cost;
    while (!isPaid(left)) {
      const payable = me.battlefield.filter((permanent) => !permanent.tapped && produces(permanent).some((color) => helpsPay(left, color)));
      const pool = (Object.keys(me.pool) as ManaColor[]).filter((color) => me.pool[color] > 0 && helpsPay(left, color));
      const reply = yield* this.ask({ kind: "mana", cost: formatCost(left), payable: payable.map((permanent) => permanent.id), pool }, `Pay ${formatCost(left)} for ${spell.name}.`, spell.id, true);
      if ("cancel" in reply) {
        for (const permanent of tapped) permanent.tapped = false;
        me.pool = poolBefore;
        return false;
      }
      const answer = reply.answer;
      if (answer.kind !== "mana") {
        this.error("bad_answer", "Tap a highlighted source or spend mana from your pool.");
        continue;
      }
      if (answer.done) {
        // Pay the rest automatically: the pool first, then sources, the ones that give a colour still owed before the rest.
        for (;;) {
          if (isPaid(left)) break;
          const color = (Object.keys(me.pool) as ManaColor[]).find((candidate) => me.pool[candidate] > 0 && helpsPay(left, candidate));
          if (color) {
            me.pool[color] -= 1;
            left = payOne(left, color).cost;
            continue;
          }
          const owed = formatCost(left);
          const sources = me.battlefield.filter((permanent) => !permanent.tapped && produces(permanent).some((made) => helpsPay(left, made)));
          const source = sources.find((permanent) => produces(permanent).some((made) => owed.includes(`{${made}}`))) ?? sources[0];
          if (!source) break;
          source.tapped = true;
          tapped.push(source);
          for (const made of produces(source)) {
            const paid = payOne(left, made);
            if (paid.used) left = paid.cost;
            else me.pool[made] += 1;
          }
        }
        this.emit();
        if (!isPaid(left)) this.error("cannot_pay", "There is not enough mana left to pay this.");
        continue;
      }
      if (answer.source) {
        const source = payable.find((permanent) => permanent.id === answer.source);
        if (!source) {
          this.error("bad_answer", "That cannot pay for this.");
          continue;
        }
        source.tapped = true;
        tapped.push(source);
        for (const color of produces(source)) {
          const paid = payOne(left, color);
          if (paid.used) left = paid.cost;
          else me.pool[color] += 1;
        }
      } else if (answer.pool && pool.includes(answer.pool as ManaColor)) {
        const color = answer.pool as ManaColor;
        me.pool[color] -= 1;
        left = payOne(left, color).cost;
      } else {
        this.error("bad_answer", "Tap a highlighted source or spend mana from your pool.");
        continue;
      }
      this.emit();
    }
    return true;
  }

  // ---- Resolving ----

  private *resolve(spell: GameObject, choices: { x?: number; mode?: string; amounts?: Record<string, number> } = {}): Flow {
    if (!this.stack.includes(spell)) return;
    const caster = this.seatOf(spell.controller)!;
    const name = spell.name;
    const targets = [...spell.targets];
    const permanent = !isType(spell, "Instant") && !isType(spell, "Sorcery");

    if (permanent) {
      const entered = this.move(spell, "battlefield", caster);
      this.log(`${name} enters the battlefield.`, caster.id);
      this.emit();
      if (name === "Champion of Wits" && caster === this.me) yield* this.championEnters(entered);
      return;
    }

    if (name === "Counterspell") {
      const target = this.stack.find((object) => object.id === targets[0]);
      if (target) {
        this.log(`${target.name} is countered.`, caster.id);
        this.move(target, "graveyard");
      }
    } else if (name === "Lightning Bolt") {
      this.damage(targets[0], 3, spell);
    } else if (name === "Blaze") {
      this.damage(targets[0], choices.x ?? 0, spell);
    } else if (name === "Abrade") {
      if (choices.mode === "destroy") {
        const target = this.find(targets[0]);
        if (target && target.zone === "battlefield") this.destroy(target.object);
      } else this.damage(targets[0], 3, spell);
    } else if (name === "Electrolyze") {
      for (const id of targets) this.damage(id, choices.amounts?.[id] ?? 0, spell);
      if (this.draw(caster, 1) > 0) this.log(`${caster.name} draws a card.`, caster.id);
    } else if (name === "Gamble" && caster === this.me) {
      yield* this.gamble(spell);
    } else if (name === "Fact or Fiction" && caster === this.me) {
      yield* this.factOrFiction(spell);
    }
    if (this.stack.includes(spell)) this.move(spell, "graveyard");
    this.emit();
    this.checkLosses();
  }

  /** Search the library: its cards are in no zone the table can see, so they travel with the prompt as `shown`. */
  private *gamble(spell: GameObject): Flow {
    const me = this.me;
    while (me.library.length > 0) {
      // Sorted, so the order of the library gives nothing away.
      const shown = [...me.library].sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id)).map((card) => this.view(card));
      const reply = yield* this.ask({ kind: "pick", min: 1, max: 1, objects: shown.map((card) => card.id), seats: [], optional: false, shown }, "Gamble: search your library for a card.", spell.id);
      const ids = "answer" in reply && reply.answer.kind === "pick" ? reply.answer.ids : [];
      const card = ids.length === 1 ? me.library.find((candidate) => candidate.id === ids[0]) : undefined;
      if (!card) {
        this.error("bad_answer", "Choose one card from your library.");
        continue;
      }
      me.library.splice(me.library.indexOf(card), 1);
      card.id = this.newId();
      me.hand.push(card);
      this.log(`${me.name} searches their library and puts a card into their hand.`, me.id);
      this.emit();
      break;
    }
    if (me.hand.length > 0) {
      const lost = this.pick(me.hand);
      const name = lost.name;
      this.move(lost, "graveyard");
      this.log(`${me.name} discards ${name} at random.`, me.id);
    }
    this.shuffle(me.library);
  }

  /** Two piles of revealed cards. The opponent's split is a script: lands apart from the rest. */
  private *factOrFiction(spell: GameObject): Flow {
    const me = this.me;
    const revealed = me.library.splice(-5).reverse();
    if (revealed.length === 0) return;
    let piles = [revealed.filter(isLand), revealed.filter((card) => !isLand(card))];
    if (piles[0].length === 0 || piles[1].length === 0) piles = [revealed.slice(0, 2), revealed.slice(2)];
    const splitter = this.living().find((seat) => seat !== me);
    this.log(`${me.name} reveals ${revealed.map((card) => card.name).join(", ")}.`, me.id);
    if (splitter) this.log(`${splitter.name} separates them into two piles.`, splitter.id);
    this.emit();
    for (;;) {
      const shown = revealed.map((card) => this.view(card));
      const reply = yield* this.ask({ kind: "piles", piles: piles.map((pile) => pile.map((card) => card.id)), shown }, "Fact or Fiction: choose the pile to put into your hand. The other goes to your graveyard.", spell.id);
      const chosen = "answer" in reply && reply.answer.kind === "piles" ? reply.answer.pile : -1;
      if (chosen !== 0 && chosen !== 1) {
        this.error("bad_answer", "Choose one of the two piles.");
        continue;
      }
      piles.forEach((pile, index) => {
        for (const card of pile) {
          card.id = this.newId();
          (index === chosen ? me.hand : me.graveyard).push(card);
        }
      });
      this.log(`${me.name} puts ${piles[chosen].length} in hand and ${piles[1 - chosen].length} in the graveyard.`, me.id);
      return;
    }
  }

  private *championEnters(champion: GameObject): Flow {
    const me = this.me;
    const count = strength(champion);
    const reply = yield* this.ask({ kind: "yesNo", yes: `Draw ${count}`, no: "Do not" }, `Champion of Wits: draw ${count} cards, then discard two?`, champion.id);
    if ("cancel" in reply || reply.answer.kind !== "yesNo" || !reply.answer.value) return;
    this.draw(me, count);
    this.log(`${me.name} draws ${count} cards.`, me.id);
    this.emit();
    const need = Math.min(2, me.hand.length);
    for (;;) {
      if (need === 0) return;
      const pick = yield* this.ask({ kind: "pick", min: need, max: need, objects: me.hand.map((card) => card.id), seats: [], optional: false, shown: [] }, `Discard ${need === 1 ? "a card" : "two cards"}.`, champion.id);
      const ids = "answer" in pick && pick.answer.kind === "pick" ? pick.answer.ids : [];
      const cards = ids.map((id) => me.hand.find((card) => card.id === id)).filter((card): card is GameObject => !!card);
      if (cards.length !== need || new Set(ids).size !== need) {
        this.error("bad_answer", `Choose exactly ${need}.`);
        continue;
      }
      for (const card of cards) this.move(card, "graveyard");
      this.log(`${me.name} discards ${cards.map((card) => card.name).join(" and ")}.`, me.id);
      return;
    }
  }

  private *upkeep(seat: SeatModel): Flow {
    const shrines = seat.battlefield.filter((permanent) => isType(permanent, "Shrine"));
    if (shrines.length === 0) return;
    const count = shrines.length;
    const abilities: GameObject[] = shrines.map((shrine) => ({ ...shrine, id: this.newId(), kind: "ability", tapped: false, attachedTo: null, targets: [], counters: {}, manaCost: "" }));
    const mine = new Set(abilities);
    this.stack.push(...abilities);
    this.log(`${seat.name}'s ${shrines.map((shrine) => shrine.name).join(" and ")} trigger.`, seat.id);
    this.emit();

    const rage = abilities.find((ability) => ability.name === "Honden of Infinite Rage");
    if (rage) {
      const legal = this.targetsFor("any");
      if (seat === this.me) {
        for (;;) {
          const reply = yield* this.ask({ kind: "pick", min: 1, max: 1, objects: legal.objects, seats: legal.seats, optional: false, shown: [] }, `Honden of Infinite Rage: choose any target for ${count} damage.`, rage.id);
          const ids = "answer" in reply && reply.answer.kind === "pick" ? reply.answer.ids : [];
          if (ids.length === 1 && (legal.objects.includes(ids[0]) || legal.seats.includes(ids[0]))) {
            rage.targets = ids;
            break;
          }
          this.error("bad_answer", "Choose one of the highlighted targets.");
        }
      } else {
        rage.targets = [this.pick(this.living().filter((other) => other !== seat)).id];
      }
      this.emit();
    }

    if (seat === this.me && abilities.length > 1) {
      for (;;) {
        const ids = abilities.map((ability) => ability.id);
        const reply = yield* this.ask({ kind: "order", objects: ids, shown: [] }, "Order your triggers. The first in the list resolves first.");
        const given = "answer" in reply && reply.answer.kind === "order" ? reply.answer.ids : [];
        if (given.length === ids.length && ids.every((id) => given.includes(id))) {
          // The first to resolve is the top of the stack, which is the end of the list.
          const ordered = [...given].reverse().map((id) => abilities.find((ability) => ability.id === id)!);
          this.stack = [...this.stack.filter((object) => !mine.has(object)), ...ordered];
          break;
        }
        this.error("bad_answer", "Put every trigger in the order.");
      }
      this.emit();
    }

    while (this.stack.some((object) => mine.has(object))) {
      const ability = this.stack.pop()!;
      if (ability.name === "Honden of Seeing Winds") {
        const drawn = this.draw(seat, count);
        this.log(`${seat.name} draws ${drawn} ${drawn === 1 ? "card" : "cards"} for Honden of Seeing Winds.`, seat.id);
      } else if (ability.targets[0]) {
        this.damage(ability.targets[0], count, ability);
      }
      this.emit();
      this.checkLosses();
    }
  }

  private damage(target: ObjectId | SeatId, amount: number, source: GameObject, combat = false): void {
    if (amount <= 0) return;
    const seat = this.seatOf(target);
    if (seat) {
      if (seat.lost) return;
      seat.life -= amount;
      this.log(`${source.name || "A face-down creature"} deals ${amount} damage to ${seat.name}.`, seat.id);
      if (combat && source.isCommander) {
        const key = `${source.owner}:${source.name}`;
        seat.commanderDamage[key] = (seat.commanderDamage[key] ?? 0) + amount;
      }
      return;
    }
    const found = this.find(target);
    if (!found || found.zone !== "battlefield") return;
    found.object.damage += amount;
    this.log(`${source.name || "A face-down creature"} deals ${amount} damage to ${found.object.name || "a face-down creature"}.`, found.object.controller);
    if (found.object.damage >= toughness(found.object)) this.destroy(found.object);
  }

  private destroy(object: GameObject): void {
    const owner = this.seatOf(object.owner)!;
    this.log(`${object.name || "A face-down creature"} is put into ${owner.name}'s ${object.isCommander ? "command zone" : "graveyard"}.`, owner.id);
    if (object.kind === "token") {
      const found = this.find(object.id);
      if (found) found.list.splice(found.list.indexOf(object), 1);
      for (const seat of this.seats) for (const permanent of seat.battlefield) if (permanent.attachedTo === object.id) permanent.attachedTo = null;
      return;
    }
    if (object.faceDown) {
      // Turned face up as it leaves: it was a Hill Giant all along.
      const card = mockCard("Hill Giant");
      Object.assign(object, { name: card.name, faceDown: false, typeLine: card.typeLine, manaCost: card.manaCost, rulesText: card.text, image: { setCode: card.setCode, collectorNumber: card.collectorNumber, normal: card.normal, artCrop: card.artCrop, back: null } });
    }
    this.move(object, object.isCommander ? "command" : "graveyard");
  }

  private checkLosses(): void {
    for (const seat of this.seats) {
      if (seat.lost) continue;
      const byCommander = Object.values(seat.commanderDamage).some((amount) => amount >= COMMANDER_LETHAL);
      if (seat.life <= 0 || byCommander || (seat.counters.poison ?? 0) >= 10) {
        this.log(`${seat.name} has lost the game.`, seat.id);
        this.eliminate(seat);
      }
    }
  }

  /** Takes a seat and everything it owns out of the game, and ends the game when one seat is left. */
  private eliminate(seat: SeatModel): void {
    seat.lost = true;
    seat.hand = [];
    seat.battlefield = [];
    seat.library = [];
    seat.command = [];
    seat.pool = emptyPool();
    this.stack = this.stack.filter((object) => object.controller !== seat.id);
    this.combat = this.combat.filter((group) => group.defending !== seat.id && this.find(group.attacker));
    if (this.living().length <= 1) this.finish(this.living());
  }

  private finish(winners: SeatModel[]): never {
    this.over = true;
    this.winners = winners.map((seat) => seat.id);
    this.priority = null;
    this.actable.clear();
    this.stack = [];
    this.combat = [];
    this.emit();
    if (winners[0]) this.log(`${winners[0].name} wins the game.`, winners[0].id);
    this.out.push({ t: "prompt", prompt: null });
    this.out.push({ t: "over", winners: this.winners });
    throw OVER;
  }

  // ---- The scripted seats ----

  private payAuto(seat: SeatModel, cost: Cost): void {
    let left = cost;
    for (const permanent of seat.battlefield) {
      if (isPaid(left)) return;
      if (permanent.tapped) continue;
      const colors = produces(permanent);
      if (colors.length === 0 || !colors.some((color) => helpsPay(left, color))) continue;
      permanent.tapped = true;
      for (const color of colors) left = payOne(left, color).cost;
    }
  }

  private *scriptedMain(seat: SeatModel): Flow {
    const land = seat.hand.find(isLand);
    if (land) {
      this.move(land, "battlefield");
      this.log(`${seat.name} plays ${land.name}.`, seat.id);
      this.emit();
    }
    const mana = this.availableMana(seat);
    const affordable = [...seat.hand, ...seat.command].filter((card) => !isLand(card) && canPay(this.fullCost(card, seat), mana));
    const card = affordable.find(isCreature) ?? affordable.find((candidate) => isType(candidate, "Artifact")) ?? affordable.find((candidate) => candidate.name === "Lightning Bolt");
    if (!card) return;

    let targets: (ObjectId | SeatId)[] = [];
    if (card.name === "Lightning Bolt") {
      const others = this.living().filter((other) => other !== seat);
      const creatures = others.flatMap((other) => other.battlefield).filter(isCreature);
      targets = [creatures.length > 0 && this.random() < 0.5 ? this.pick(creatures).id : this.pick(others).id];
    }
    const cost = this.fullCost(card, seat);
    const wasCommander = seat.command.includes(card);
    this.payAuto(seat, cost);
    const spell = this.move(card, "stack");
    spell.targets = targets;
    if (wasCommander) seat.commanderCasts += 1;
    this.log(`${seat.name} casts ${spell.name}.`, seat.id);
    this.emit();
    if (!this.me.lost) yield* this.priorityWindow(`${seat.name} casts ${spell.name}. Respond, or press OK to let it resolve.`);
    yield* this.resolve(spell);
  }

  // ---- Combat ----

  private canBlock(blocker: GameObject, attacker: GameObject): boolean {
    return !hasKeyword(attacker, "Flying") || hasKeyword(blocker, "Flying");
  }

  private *combatFor(seat: SeatModel): Flow {
    const eligible = seat.battlefield.filter((permanent) => (isCreature(permanent) || permanent.faceDown) && !permanent.tapped && !permanent.summoningSick);
    const defenders = this.living().filter((other) => other !== seat);
    if (eligible.length === 0 || defenders.length === 0) return;

    // A long pass on your own turn skips your attack too.
    if (seat === this.me && this.autoPass) return;
    this.setStep("combat", "Declare attackers");
    let attacks: { attacker: ObjectId; defender: SeatId | ObjectId }[] = [];
    if (seat === this.me) {
      for (;;) {
        const reply = yield* this.ask({ kind: "attackers", canAttack: eligible.map((creature) => creature.id), defenders: defenders.map((other) => other.id) }, "Declare attackers. Confirm with none to skip combat.");
        const given = "answer" in reply && reply.answer.kind === "attackers" ? reply.answer.attacks : null;
        const legal = given !== null && new Set(given.map((attack) => attack.attacker)).size === given.length && given.every((attack) => eligible.some((creature) => creature.id === attack.attacker) && defenders.some((other) => other.id === attack.defender));
        if (given && legal) {
          attacks = given;
          break;
        }
        this.error("bad_answer", "Choose attackers from the highlighted creatures, each at one player.");
      }
    } else {
      for (const creature of eligible) {
        if (this.random() > 0.65) continue;
        const atYou = !this.attackedYou && !this.me.lost;
        const defender = atYou ? this.me : this.pick(defenders);
        if (defender === this.me) this.attackedYou = true;
        attacks.push({ attacker: creature.id, defender: defender.id });
      }
    }
    if (attacks.length === 0) return;

    for (const attack of attacks) this.find(attack.attacker)!.object.tapped = true;
    this.combat = attacks.map((attack) => ({ attacker: attack.attacker, defending: attack.defender, blockers: [] }));
    const names = attacks.map((attack) => `${this.find(attack.attacker)!.object.name || "a face-down creature"} at ${this.seatOf(attack.defender)?.name ?? "a permanent"}`);
    this.log(`${seat.name} attacks: ${names.join(", ")}.`, seat.id);
    this.emit();

    this.setStep("combat", "Declare blockers");
    for (const defender of defenders) {
      const incoming = this.combat.filter((group) => group.defending === defender.id);
      const able = defender.battlefield.filter((permanent) => (isCreature(permanent) || permanent.faceDown) && !permanent.tapped);
      if (incoming.length === 0 || able.length === 0) continue;
      if (defender === this.me) {
        for (;;) {
          const reply = yield* this.ask({ kind: "blockers", canBlock: able.map((creature) => creature.id), attackers: incoming.map((group) => group.attacker) }, "Declare blockers. Confirm with none to take the damage.");
          const given = "answer" in reply && reply.answer.kind === "blockers" ? reply.answer.blocks : null;
          if (!given || new Set(given.map((block) => block.blocker)).size !== given.length || !given.every((block) => able.some((creature) => creature.id === block.blocker) && incoming.some((group) => group.attacker === block.attacker))) {
            this.error("bad_answer", "Each blocker blocks one of the creatures attacking you.");
            continue;
          }
          const illegal = given.find((block) => !this.canBlock(this.find(block.blocker)!.object, this.find(block.attacker)!.object));
          if (illegal) {
            this.error("cannot_block", `${this.find(illegal.blocker)!.object.name} cannot block a creature with flying.`);
            continue;
          }
          for (const block of given) incoming.find((group) => group.attacker === block.attacker)!.blockers.push(block.blocker);
          break;
        }
      } else {
        const free = [...able];
        for (const group of incoming) {
          const attacker = this.find(group.attacker)!.object;
          const at = free.findIndex((creature) => this.canBlock(creature, attacker) && (toughness(creature) > strength(attacker) || strength(creature) >= toughness(attacker)));
          if (at >= 0 && this.random() < 0.6) group.blockers.push(free.splice(at, 1)[0].id);
        }
      }
    }
    const blocked = this.combat.filter((group) => group.blockers.length > 0);
    if (blocked.length > 0) this.log(blocked.map((group) => `${this.find(group.blockers[0])!.object.name || "A face-down creature"} blocks ${this.find(group.attacker)!.object.name || "a face-down creature"}`).join(". ") + ".");
    this.emit();

    this.setStep("combat", "Combat damage");
    for (const group of [...this.combat]) {
      const attacker = this.find(group.attacker)?.object;
      if (!attacker) continue;
      if (group.blockers.length === 0) {
        this.damage(group.defending, strength(attacker), attacker, true);
        continue;
      }
      const blockers = group.blockers.map((id) => this.find(id)?.object).filter((object): object is GameObject => !!object);
      const power = strength(attacker);
      const back = blockers.reduce((total, blocker) => total + strength(blocker), 0);
      if (blockers[0]) this.damage(blockers[0].id, power, attacker, true);
      if (blockers[0]) this.damage(attacker.id, back, blockers[0], true);
    }
    this.combat = [];
    this.emit();
    this.checkLosses();
  }
}
