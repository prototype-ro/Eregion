/*
 * Made-up data for the mulligan lab: real cards with the pictures Scryfall serves for them (names and pictures belong
 * to Wizards of the Coast), shaped exactly like the protocol's GameObject, Seat and Prompt, so the screen chosen here
 * reads the same fields the bridge sends. One thing is not in the protocol yet: what each other player has done so far
 * in the pregame (deciding, kept with N, choosing their bottom cards). It is marked PROPOSED below.
 */

import type { GameObject, Prompt, Seat, SeatId } from "@/lib/play/protocol";

const sf = (path: string) => `https://cards.scryfall.io/normal/front/${path}`;
const sfBack = (path: string) => `https://cards.scryfall.io/normal/back/${path}`;

interface Raw {
  name: string;
  typeLine: string;
  manaCost: string;
  normal: string;
  back?: string;
  /** Shown on the screen when the card has a second face. */
  backName?: string;
  /** CR 103.6: a card that can do something from the opening hand. */
  opening?: string;
}

const RAW: Raw[] = [
  { name: "Command Tower", typeLine: "Land", manaCost: "", normal: sf("a/7/a73297d2-580c-4174-a427-265f6916d09f.jpg?1793021256") },
  { name: "Island", typeLine: "Basic Land", manaCost: "", normal: sf("1/3/1335d293-3dd2-4f13-bd2c-22181f4528ee.jpg?1791578424") },
  { name: "Mountain", typeLine: "Basic Land", manaCost: "", normal: sf("8/5/85177bd7-6c50-48da-b692-ae5fe7bd357c.jpg?1791578439") },
  {
    name: "Shatterskull Smashing",
    typeLine: "Sorcery",
    manaCost: "{X}{R}{R}",
    normal: sf("b/c/bc7239ea-f8aa-4a6f-87bd-c35359635673.jpg?1783929355"),
    back: sfBack("b/c/bc7239ea-f8aa-4a6f-87bd-c35359635673.jpg?1783929355"),
    backName: "Shatterskull, the Hammer Pass (land)",
  },
  { name: "Sol Ring", typeLine: "Artifact", manaCost: "{1}", normal: sf("f/c/fc817e07-c1f3-469f-9cf7-0945dea7400f.jpg?1793021181") },
  {
    name: "Delver of Secrets",
    typeLine: "Creature",
    manaCost: "{U}",
    normal: sf("6/9/6904ea20-e504-47da-95a0-08739fdde260.jpg?1783908173"),
    back: sfBack("6/9/6904ea20-e504-47da-95a0-08739fdde260.jpg?1783908173"),
    backName: "Insectile Aberration",
  },
  {
    name: "Leyline of Anticipation",
    typeLine: "Enchantment",
    manaCost: "{2}{U}{U}",
    normal: sf("f/5/f57bdaa1-ce8a-4103-8598-fee751e65a53.jpg?1783922469"),
    opening: "If this card is in your opening hand, you may begin the game with it on the battlefield.",
  },
  { name: "Shivan Dragon", typeLine: "Creature", manaCost: "{4}{R}{R}", normal: sf("7/0/702c4781-670b-49ae-b511-90ed119841b0.jpg?1787562519") },
  { name: "Arcane Signet", typeLine: "Artifact", manaCost: "{2}", normal: sf("7/9/795df2ee-fbfc-4961-852c-e3ec50cc52da.jpg?1793021117") },
  { name: "Brainstorm", typeLine: "Instant", manaCost: "{U}", normal: sf("1/e/1ede3080-8c47-48a0-b757-92c3fa91fac0.jpg?1793281332") },
  { name: "Counterspell", typeLine: "Instant", manaCost: "{U}{U}", normal: sf("4/f/4f616706-ec97-4923-bb1e-11a69fbaa1f8.jpg?1783909630") },
  { name: "Talrand, Sky Summoner", typeLine: "Legendary Creature", manaCost: "{2}{U}{U}", normal: sf("1/b/1be3ed47-072e-481a-b3d9-dc232ac4b24f.jpg?1783911937") },
  { name: "Lightning Bolt", typeLine: "Instant", manaCost: "{R}", normal: sf("7/6/7673784e-db4b-43a1-8d55-1bb9fc1e284f.jpg?1783903008") },
  { name: "Fact or Fiction", typeLine: "Instant", manaCost: "{3}{U}", normal: sf("e/b/eb1a25c5-1918-40f3-b54f-5d31cf6b4eb2.jpg?1789599811") },
  { name: "Electrolyze", typeLine: "Instant", manaCost: "{1}{U}{R}", normal: sf("5/1/5112af09-1305-4e00-8273-403eac40786f.jpg?1783935511") },
  { name: "Bonesplitter", typeLine: "Artifact", manaCost: "{1}", normal: sf("6/9/690972a8-72df-4050-a353-16e45589167c.jpg?1783928693") },
  { name: "Champion of Wits", typeLine: "Creature", manaCost: "{2}{U}", normal: sf("4/8/489e339b-3bc6-4221-9734-d796b65910d2.jpg?1783923284") },
  { name: "Air Elemental", typeLine: "Creature", manaCost: "{3}{U}{U}", normal: sf("8/1/81ac7bdf-a722-4bed-b480-a1c2f80c5d64.jpg?1783908780") },
];

const COMMANDER_RAW: Raw = {
  name: "Jhoira, Weatherlight Captain",
  typeLine: "Legendary Creature",
  manaCost: "{2}{U}{R}",
  normal: sf("7/7/776f490a-2f75-4c18-8164-56bd65bb09c6.jpg?1783906028"),
};

/** What the lab knows about a card beyond the protocol (only for wording on the screen). */
export interface LabCard extends GameObject {
  backName: string | null;
  opening: string | null;
}

let next = 100;
function object(raw: Raw, commander = false): LabCard {
  next += 1;
  return {
    id: `o${next}`,
    name: raw.name,
    faceDown: false,
    kind: "card",
    typeLine: raw.typeLine,
    manaCost: raw.manaCost,
    rulesText: raw.opening ?? "",
    power: null,
    toughness: null,
    loyalty: null,
    owner: "1",
    controller: "1",
    tapped: false,
    summoningSick: false,
    counters: {},
    damage: 0,
    attachedTo: null,
    targets: [],
    isCommander: commander,
    image: { setCode: "", collectorNumber: "", normal: raw.normal, artCrop: null, back: raw.back ?? null },
    canAct: false,
    backName: raw.backName ?? null,
    opening: raw.opening ?? null,
  };
}

const byName = (name: string) => RAW.find((raw) => raw.name === name)!;
const hand = (...names: string[]) => names.map((name) => object(byName(name)));

/** Each mulligan deals the next of these (London: always seven). Hand 0 holds both two-faced cards and the Leyline. */
export const HANDS: LabCard[][] = [
  hand("Command Tower", "Island", "Shatterskull Smashing", "Sol Ring", "Delver of Secrets", "Leyline of Anticipation", "Shivan Dragon"),
  hand("Mountain", "Island", "Arcane Signet", "Brainstorm", "Counterspell", "Talrand, Sky Summoner", "Lightning Bolt"),
  hand("Island", "Mountain", "Command Tower", "Champion of Wits", "Electrolyze", "Bonesplitter", "Air Elemental"),
  hand("Island", "Fact or Fiction", "Sol Ring", "Lightning Bolt", "Brainstorm", "Shivan Dragon", "Mountain"),
];

export const COMMANDER: LabCard = object(COMMANDER_RAW, true);

export const YOU: SeatId = "1";

const NAMES = ["Aldis", "Mirel", "Thane", "Orla", "Bren", "Cael", "Ilse", "Varn"];

/**
 * PROPOSED, not in docs/play/protocol.md: where each seat is in the pregame, so the screen can show it while everyone
 * decides at once. `taken` counts every mulligan taken, free or not.
 */
export type Pregame =
  | { kind: "deciding"; taken: number }
  | { kind: "bottom"; taken: number; count: number }
  | { kind: "kept"; taken: number; count: number }
  | { kind: "revealing" };

/** Seats in turn order, built like the protocol's Seat (hands of others hidden). */
export function seats(count: number): Seat[] {
  return NAMES.slice(0, count).map((name, i) => ({
    id: String(i + 1),
    name,
    userId: null,
    connected: true,
    lost: false,
    life: 40,
    counters: {},
    commanderDamage: {},
    manaPool: { W: 0, U: 0, B: 0, R: 0, G: 0, C: 0 },
    handCount: 7,
    libraryCount: 92,
    sleeve: null,
    playmat: null,
    hand: null,
    battlefield: [],
    graveyard: [],
    exile: [],
    command: [],
  }));
}

/** The seat that plays first, chosen before mulligans (CR 103.1). Thane at three seats and up, otherwise Mirel. */
export const firstSeat = (count: number): SeatId => (count >= 3 ? "3" : "2");

/** Rule 103.5c: in a multiplayer game the first mulligan is free. Two players: every mulligan counts. */
export const firstIsFree = (count: number) => count >= 3;

/** How many cards go to the bottom after keeping, given the mulligans taken. */
export const bottomCount = (taken: number, players: number) => Math.max(0, taken - (firstIsFree(players) ? 1 : 0));

/**
 * What the other seats are doing, as a script over time since the lab clock started. When the lab's simulation is
 * off the clock stays at 3 s, which gives a mix: one deciding, one after a mulligan, one kept.
 */
const SCRIPTS: Array<Array<[number, Pregame]>> = [
  [], // you
  [[0, { kind: "deciding", taken: 0 }], [2600, { kind: "deciding", taken: 1 }], [6200, { kind: "bottom", taken: 2, count: 1 }], [8200, { kind: "kept", taken: 2, count: 6 }]],
  [[0, { kind: "deciding", taken: 0 }], [1800, { kind: "kept", taken: 0, count: 7 }]],
  [[0, { kind: "deciding", taken: 0 }], [4300, { kind: "kept", taken: 1, count: 7 }]],
  [[0, { kind: "deciding", taken: 0 }], [3400, { kind: "deciding", taken: 1 }], [5200, { kind: "kept", taken: 1, count: 7 }]],
  [[0, { kind: "deciding", taken: 0 }], [900, { kind: "kept", taken: 0, count: 7 }]],
  [[0, { kind: "deciding", taken: 0 }], [2200, { kind: "deciding", taken: 1 }], [3900, { kind: "deciding", taken: 2 }], [7000, { kind: "bottom", taken: 2, count: 1 }], [9000, { kind: "kept", taken: 2, count: 6 }]],
  [[0, { kind: "deciding", taken: 0 }], [5600, { kind: "kept", taken: 0, count: 7 }]],
];

export function othersAt(count: number, clock: number, players: number): Array<{ seat: Seat; status: Pregame }> {
  const all = seats(count);
  return all.slice(1).map((seat, i) => {
    const script = SCRIPTS[i + 1] ?? SCRIPTS[2];
    let status: Pregame = { kind: "deciding", taken: 0 };
    for (const [at, value] of script) if (clock >= at) status = value;
    // Two players: the first mulligan is not free, so a seat that kept after one keeps six.
    if (status.kind === "kept" && status.taken > 0) status = { ...status, count: 7 - bottomCount(status.taken, players) };
    if (status.kind === "bottom") status = { ...status, count: bottomCount(status.taken, players) };
    if (status.kind === "bottom" && status.count === 0) status = { kind: "kept", taken: status.taken, count: 7 };
    return { seat: { ...seat, handCount: status.kind === "kept" ? status.count : 7 }, status };
  });
}

/** The prompts the bridge sends for each moment, exactly in the protocol's shape. */
export function mulliganPrompt(handSize: number, taken: number, players: number): Prompt {
  const n = bottomCount(taken, players);
  return {
    id: `p-mull-${taken}`,
    text: n === 0 ? "Keep this hand?" : `Keep this hand? You will put ${n} on the bottom.`,
    source: null,
    cancellable: false,
    kind: "mulligan",
    handSize,
  };
}

export function bottomPrompt(hand: GameObject[], n: number): Prompt {
  return {
    id: `p-bottom-${n}`,
    text: `Put ${n} ${n === 1 ? "card" : "cards"} from your hand on the bottom of your library.`,
    source: null,
    cancellable: false,
    kind: "pick",
    min: n,
    max: n,
    objects: hand.map((card) => card.id),
    seats: [],
    optional: false,
    shown: [],
  };
}

/** CR 103.6, after everyone keeps, in turn order. XMage asks it as a yes or no about one card. */
export function openingPrompt(card: GameObject): Prompt {
  return {
    id: `p-open-${card.id}`,
    text: `Begin the game with ${card.name} on the battlefield?`,
    source: card.id,
    cancellable: false,
    kind: "yesNo",
    yes: "Put it onto the battlefield",
    no: "Keep it in hand",
  };
}
