/*
 * The lab's engine: one moment of a game, spoken in the bridge protocol (lib/play/protocol.ts) exactly. A spell of
 * {2}{R}{R} in the hand over a full board; cast it and it asks for mana with the lands and rocks lit, two taps and
 * "pay the rest" pay it, and it resolves. `reset` deals the same moment again.
 */

import type { ClientMessage, EngineAdapter, GameObject, LinkStatus, Prompt, Seat, ServerMessage, TableState } from "@/lib/play/protocol";
import { LAB_CARDS } from "./cards";
import type { LabSettings } from "./settings";

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

const YOU = "s-you";
const FOE = "s-foe";
export const SPELL_ID = "h-spell";
/** The spell's id on the stack: the engine gives an object a new id in each zone. */
export const STACK_ID = "st-spell";

function object(id: string, name: string, owner: string, extra: Partial<GameObject> = {}): GameObject {
  const card = LAB_CARDS[name];
  return {
    id,
    name,
    faceDown: false,
    kind: "card",
    typeLine: card?.typeLine ?? "",
    manaCost: card?.manaCost ?? "",
    rulesText: card?.text ?? "",
    power: card?.power ?? null,
    toughness: card?.toughness ?? null,
    loyalty: null,
    owner,
    controller: owner,
    tapped: false,
    summoningSick: false,
    counters: {},
    damage: 0,
    attachedTo: null,
    targets: [],
    isCommander: false,
    image: card ? { setCode: card.setCode, collectorNumber: card.collectorNumber, normal: card.normal, artCrop: card.artCrop, back: null } : null,
    canAct: false,
    ...extra,
  };
}

function seat(id: string, name: string, battlefield: GameObject[], hand: GameObject[] | null, handCount: number): Seat {
  return {
    id,
    name,
    userId: null,
    connected: true,
    lost: false,
    life: 40,
    counters: {},
    commanderDamage: {},
    manaPool: { W: 0, U: 0, B: 0, R: 0, G: 0, C: 0 },
    handCount,
    libraryCount: 71,
    sleeve: null,
    playmat: null,
    hand,
    battlefield,
    graveyard: [],
    exile: [],
    command: [],
    pregame: null,
  };
}

/** The player's board: lands in a row, creatures and rocks. Ids say what they are: L lands, C creatures, A artifacts. */
export function board(density: LabSettings["board"]): GameObject[] {
  if (density === "packed") {
    // Every row full: no clear ground close to the lands, so a card let go there turns faint (castHold "clear").
    const lands = ["Plains", "Plains", "Plains", "Mountain", "Mountain", "Mountain", "Mountain", "Command Tower", "Sacred Foundry", "Mountain", "Plains", "Mountain", "Mountain", "Plains"];
    const creatures = ["Adeline, Resplendent Cathar", "Goblin Rabblemaster", "Monastery Swiftspear", "Serra Angel", "Llanowar Elves", "Goblin Rabblemaster", "Monastery Swiftspear", "Serra Angel"];
    const rocks = ["Arcane Signet", "Boros Signet", "Mind Stone", "Arcane Signet", "Boros Signet", "Mind Stone"];
    return [...lands.map((name, index) => object(`L${index}`, name, YOU)), ...creatures.map((name, index) => object(`C${index}`, name, YOU)), ...rocks.map((name, index) => object(`A${index}`, name, YOU))];
  }
  const lands = density === "crowded" ? ["Plains", "Plains", "Mountain", "Mountain", "Command Tower", "Mountain", "Sacred Foundry", "Plains", "Mountain", "Mountain"] : ["Plains", "Mountain", "Command Tower", "Mountain"];
  const creatures = density === "crowded" ? ["Adeline, Resplendent Cathar", "Goblin Rabblemaster", "Monastery Swiftspear", "Serra Angel"] : ["Monastery Swiftspear"];
  const rocks = density === "crowded" ? ["Arcane Signet", "Boros Signet", "Mind Stone"] : [];
  return [
    ...lands.map((name, index) => object(`L${index}`, name, YOU)),
    ...creatures.map((name, index) => object(`C${index}`, name, YOU)),
    ...rocks.map((name, index) => object(`A${index}`, name, YOU)),
  ];
}

/** The lands the loop taps, red ones near the middle of the row. */
export function tapsFor(density: LabSettings["board"]): string[] {
  return density === "light" ? ["L1", "L3"] : ["L3", "L5"];
}

export interface LabEngine extends EngineAdapter {
  /** Deals the moment again with these settings. */
  reset(settings: LabSettings): void;
  /** Where the moment is: before the cast, paying, paid (on the stack), resolved. */
  readonly phase: "ready" | "targeting" | "paying" | "paid" | "resolved";
}

export function createLabEngine(initial: LabSettings): LabEngine {
  const listeners = new Set<(message: ServerMessage) => void>();
  const statusListeners = new Set<(status: LinkStatus) => void>();
  let settings = initial;
  let seq = 0;
  let promptNo = 0;
  let closed = false;
  let phase: LabEngine["phase"] = "ready";
  let mine: GameObject[] = [];
  let hand: GameObject[] = [];
  let stack: GameObject[] = [];
  let graveyard: GameObject[] = [];
  let paid = 0;
  let timers: number[] = [];

  const deliver = (message: ServerMessage) => {
    if (!closed) listeners.forEach((listener) => listener(message));
  };
  const later = (run: () => void, ms: number) => timers.push(window.setTimeout(run, ms));
  const foeBoard = () => [
    ...["Plains", "Plains", "Plains", "Command Tower"].map((name, index) => object(`F${index}`, name, FOE)),
    object("FC0", "Serra Angel", FOE),
    object("FC1", "Llanowar Elves", FOE),
  ];
  const snapshot = (): TableState => {
    const you = seat(YOU, "You", mine, hand, hand.length);
    you.graveyard = graveyard;
    return {
      stage: "playing",
      turn: 6,
      phase: "main1",
      step: "Precombat Main",
      activeSeat: YOU,
      prioritySeat: YOU,
      seats: [you, { ...seat(FOE, "Mirel", foeBoard(), null, 5), life: foeLife }],
      stack,
      combat: [],
      startingSeat: YOU,
    };
  };
  const sendState = () => deliver({ t: "state", seq: ++seq, state: snapshot() });
  const ask = (body: DistributiveOmit<Prompt, "id">) => deliver({ t: "prompt", prompt: { ...body, id: `lab-${++promptNo}` } as Prompt });
  const priority = () => ask({ kind: "priority", text: "Play spells and abilities.", source: null, cancellable: false, canPass: true, passUntil: ["nextStep", "endOfTurn"] });
  const payable = () => mine.filter((one) => !one.tapped && (one.id.startsWith("L") || one.id.startsWith("A"))).map((one) => one.id);
  const bolt = () => settings.spell === "Lightning Bolt";
  const total = () => (bolt() ? 1 : 4);
  const costLeft = () => (bolt() ? ["{R}", ""] : ["{2}{R}{R}", "{2}{R}", "{2}", "", ""])[Math.min(paid, total())];
  const askMana = () => {
    const cost = costLeft();
    ask({ kind: "mana", text: `Pay ${cost} ${settings.spell}`, source: STACK_ID, cancellable: true, cost, payable: payable(), pool: [] });
  };
  let foeLife = 40;

  function deal(): void {
    timers.forEach((timer) => window.clearTimeout(timer));
    timers = [];
    phase = "ready";
    paid = 0;
    foeLife = 40;
    mine = board(settings.board);
    hand = [object(SPELL_ID, settings.spell, YOU, { canAct: true }), object("h-bolt", "Monastery Swiftspear", YOU, { canAct: true }), object("h-land", "Mountain", YOU, { canAct: true }), object("h-tower", "Plains", YOU, { canAct: true })];
    stack = [];
    graveyard = [];
    sendState();
    priority();
  }

  function tap(id: string): void {
    mine = mine.map((one) => (one.id === id ? { ...one, tapped: true } : one));
  }

  /** The player's spell resolves: a permanent onto the battlefield, anything else to the graveyard (each a new id, as the engine gives). */
  function resolve(): void {
    const spell = stack.find((one) => one.id === STACK_ID);
    if (!spell) return;
    stack = stack.filter((one) => one !== spell);
    phase = "resolved";
    if (spell.typeLine.includes("Creature")) mine = [...mine, { ...spell, id: "bf-spell", kind: "card", targets: [], summoningSick: true, canAct: false }];
    else graveyard = [...graveyard, { ...spell, id: "gy-spell", kind: "card", targets: [], canAct: false }];
    if (bolt()) foeLife -= 3;
    sendState();
    priority();
  }

  /** An opponent's Lightning Bolt at the player's first creature, on top of the player's spell; it resolves first. */
  function respond(): void {
    const victim = mine.find((one) => one.id.startsWith("C"));
    stack = [object("st-foe", "Lightning Bolt", FOE, { kind: "spell", targets: victim ? [victim.id] : [] }), ...stack];
    sendState();
    priority();
    later(() => {
      stack = stack.filter((one) => one.id !== "st-foe");
      if (victim) {
        mine = mine.filter((one) => one.id !== victim.id);
        graveyard = [...graveyard, { ...victim, id: `gy-${victim.id}` }];
      }
      sendState();
      priority();
      later(resolve, 1500);
    }, 2400);
  }

  function paidUp(): void {
    phase = "paid";
    priority();
    // The opponents pass, or one answers first; then it resolves.
    if (settings.response) later(respond, 700);
    else later(resolve, 1100);
  }

  function receive(message: ClientMessage): void {
    if (message.t === "answer") {
      const answer = message.answer;
      if (answer.kind === "act" && answer.object === SPELL_ID && phase === "ready") {
        const card = hand.find((one) => one.id === SPELL_ID);
        if (!card) return;
        hand = hand.filter((one) => one.id !== SPELL_ID).map((one) => ({ ...one, canAct: false }));
        stack = [{ ...card, id: STACK_ID, kind: "spell", canAct: false }];
        sendState();
        if (bolt()) {
          phase = "targeting";
          ask({ kind: "pick", text: "Choose any target.", source: STACK_ID, cancellable: true, min: 1, max: 1, objects: mine.filter((one) => one.id.startsWith("C")).map((one) => one.id), seats: [FOE, YOU], optional: false, shown: [] });
        } else {
          phase = "paying";
          askMana();
        }
        return;
      }
      if (answer.kind === "pick" && phase === "targeting") {
        stack = stack.map((one) => (one.id === STACK_ID ? { ...one, targets: answer.ids } : one));
        phase = "paying";
        sendState();
        askMana();
        return;
      }
      if (answer.kind === "mana" && phase === "paying") {
        if (answer.source && payable().includes(answer.source)) {
          tap(answer.source);
          paid += 1;
        } else if (answer.done) {
          // The rest paid automatically: the next untapped sources.
          for (const id of payable().slice(0, total() - paid)) tap(id);
          paid = total();
        }
        sendState();
        if (paid >= total()) paidUp();
        else askMana();
        return;
      }
      if (answer.kind === "pass" && phase === "paid" && !settings.response) {
        resolve();
        return;
      }
      return;
    }
    if (message.t === "cancel" && (phase === "paying" || phase === "targeting")) {
      // Backed out: the card is in the hand again, nothing paid.
      phase = "ready";
      paid = 0;
      mine = mine.map((one) => ({ ...one, tapped: false }));
      const card = stack.find((one) => one.id === STACK_ID);
      stack = [];
      if (card) hand = [{ ...card, id: SPELL_ID, kind: "card", targets: [], canAct: true }, ...hand.map((one) => ({ ...one, canAct: true }))];
      sendState();
      priority();
      return;
    }
    if (message.t === "resync") {
      sendState();
      if (phase === "paying") askMana();
      else priority();
    }
  }

  return {
    get phase() {
      return phase;
    },
    reset(next: LabSettings) {
      settings = next;
      deal();
    },
    async connect() {
      statusListeners.forEach((listener) => listener("open"));
      window.setTimeout(() => {
        deliver({ t: "hello", protocol: 1, you: YOU });
        deal();
      }, 0);
    },
    onMessage(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    onStatus(listener) {
      statusListeners.add(listener);
      return () => statusListeners.delete(listener);
    },
    send(message) {
      receive(message);
    },
    close() {
      closed = true;
      timers.forEach((timer) => window.clearTimeout(timer));
      statusListeners.forEach((listener) => listener("closed"));
    },
  };
}
