/*
 * Made-up games for the actions lab. Real cards with the pictures Scryfall serves for them (names, text and pictures
 * belong to Wizards of the Coast). Every step holds a protocol TableState and the protocol Prompt the viewing seat has,
 * exactly as the bridge sends them, plus a `ui` object for what only the table decides (where a picked card waits, what
 * just resolved, the take-back state). The ui part is what the winning design adds on the table side.
 */

import type { GameObject, Prompt, SeatId, TableState } from "@/lib/play/protocol";

const sf = (path: string) => `https://cards.scryfall.io/normal/front/${path}`;

interface Raw {
  name: string;
  typeLine: string;
  manaCost: string;
  rulesText: string;
  img: string;
  pt?: [string, string];
  loyalty?: string;
  /** The lab's own note: casting it asks for a target (used by the "only spells with targets" confirm setting). */
  targets?: boolean;
  token?: boolean;
}

export const CARDS = {
  abrade: { name: "Abrade", typeLine: "Instant", manaCost: "{1}{R}", rulesText: "Choose one:\n• Abrade deals 3 damage to target creature.\n• Destroy target artifact.", img: sf("8/4/847b4081-25c9-4a9a-a2f3-d5fdadbfe81b.jpg?1793111894"), targets: true },
  shock: { name: "Shock", typeLine: "Instant", manaCost: "{R}", rulesText: "Shock deals 2 damage to any target.", img: sf("b/2/b23900fb-efe9-43ab-9f67-4545dd01fb9c.jpg?1783903007"), targets: true },
  talrand: { name: "Talrand, Sky Summoner", typeLine: "Legendary Creature, Merfolk Wizard", manaCost: "{2}{U}{U}", rulesText: "Whenever you cast an instant or sorcery spell, create a 2/2 blue Drake creature token with flying.", img: sf("1/b/1be3ed47-072e-481a-b3d9-dc232ac4b24f.jpg?1783911937"), pt: ["2", "2"] },
  steamVents: { name: "Steam Vents", typeLine: "Land, Island Mountain", manaCost: "", rulesText: "{T}: Add {U} or {R}.", img: sf("a/8/a83903c7-fd51-4526-aed2-359e946fea36.jpg?1784036844") },
  wateryGrave: { name: "Watery Grave", typeLine: "Land, Island Swamp", manaCost: "", rulesText: "{T}: Add {U} or {B}.", img: sf("5/5/5525d6a6-e532-4047-9da4-bfae7927fecc.jpg?1784036860") },
  island: { name: "Island", typeLine: "Basic Land, Island", manaCost: "", rulesText: "{T}: Add {U}.", img: sf("1/3/1335d293-3dd2-4f13-bd2c-22181f4528ee.jpg?1791578424") },
  swamp: { name: "Swamp", typeLine: "Basic Land, Swamp", manaCost: "", rulesText: "{T}: Add {B}.", img: sf("b/2/b233b117-9369-45c1-80c5-cc857386b6be.jpg?1791578437") },
  mountain: { name: "Mountain", typeLine: "Basic Land, Mountain", manaCost: "", rulesText: "{T}: Add {R}.", img: sf("8/5/85177bd7-6c50-48da-b692-ae5fe7bd357c.jpg?1791578439") },
  forest: { name: "Forest", typeLine: "Basic Land, Forest", manaCost: "", rulesText: "{T}: Add {G}.", img: sf("2/e/2e781bfd-f8cb-4d20-b977-4359f3a21311.jpg?1791578317") },
  rootbound: { name: "Rootbound Crag", typeLine: "Land", manaCost: "", rulesText: "{T}: Add {R} or {G}.", img: sf("4/2/42d174e5-b8c2-45eb-8e08-1b94fc27cbee.jpg?1783903194") },
  counterspell: { name: "Counterspell", typeLine: "Instant", manaCost: "{U}{U}", rulesText: "Counter target spell.", img: sf("4/f/4f616706-ec97-4923-bb1e-11a69fbaa1f8.jpg?1783909630"), targets: true },
  opt: { name: "Opt", typeLine: "Instant", manaCost: "{U}", rulesText: "Scry 1. Draw a card.", img: sf("b/b/bbc99a51-1501-4525-a3cc-f48249b64bed.jpg?1783907102") },
  brainstorm: { name: "Brainstorm", typeLine: "Instant", manaCost: "{U}", rulesText: "Draw three cards, then put two cards from your hand on top of your library in any order.", img: sf("1/e/1ede3080-8c47-48a0-b757-92c3fa91fac0.jpg?1793281332") },
  shivan: { name: "Shivan Dragon", typeLine: "Creature, Dragon", manaCost: "{4}{R}{R}", rulesText: "Flying. {R}: Shivan Dragon gets +1/+0 until end of turn.", img: sf("7/0/702c4781-670b-49ae-b511-90ed119841b0.jpg?1787562519"), pt: ["5", "5"] },
  solRing: { name: "Sol Ring", typeLine: "Artifact", manaCost: "{1}", rulesText: "{T}: Add {C}{C}.", img: sf("f/c/fc817e07-c1f3-469f-9cf7-0945dea7400f.jpg?1793021181") },
  signet: { name: "Arcane Signet", typeLine: "Artifact", manaCost: "{2}", rulesText: "{T}: Add one mana of any color in your commander's color identity.", img: sf("7/9/795df2ee-fbfc-4961-852c-e3ec50cc52da.jpg?1793021117") },
  jace: { name: "Jace, the Mind Sculptor", typeLine: "Legendary Planeswalker, Jace", manaCost: "{2}{U}{U}", rulesText: "+2: Look at the top card of target player's library. You may put that card on the bottom.\n0: Draw three cards, then put two cards from your hand on top of your library in any order.\n−1: Return target creature to its owner's hand.\n−12: Exile all cards from target player's library, then that player shuffles their hand into their library.", img: sf("c/8/c8817585-0d32-4d56-9142-0d29512e86a9.jpg?1783930196"), loyalty: "3" },
  bmc: { name: "Black Market Connections", typeLine: "Enchantment", manaCost: "{2}{B}", rulesText: "At the beginning of your first main phase, choose one or more:\n• Sell Contraband: Create a Treasure token. You lose 1 life.\n• Buy Information: Draw a card. You lose 2 life.\n• Hire a Mercenary: Create a 3/2 colorless Shapeshifter creature token with changeling. You lose 3 life.", img: sf("9/d/9d9ca869-e68a-4f53-9f52-85c714dac6f3.jpg?1783903238") },
  fof: { name: "Fact or Fiction", typeLine: "Instant", manaCost: "{3}{U}", rulesText: "Reveal the top five cards of your library. An opponent separates them into two piles. Put one pile into your hand and the other into your graveyard.", img: sf("e/b/eb1a25c5-1918-40f3-b54f-5d31cf6b4eb2.jpg?1789599811") },
  bolt: { name: "Lightning Bolt", typeLine: "Instant", manaCost: "{R}", rulesText: "Lightning Bolt deals 3 damage to any target.", img: sf("7/6/7673784e-db4b-43a1-8d55-1bb9fc1e284f.jpg?1783903008"), targets: true },
  electrolyze: { name: "Electrolyze", typeLine: "Instant", manaCost: "{1}{U}{R}", rulesText: "Electrolyze deals 2 damage divided as you choose among one or two targets. Draw a card.", img: sf("5/1/5112af09-1305-4e00-8273-403eac40786f.jpg?1783935511"), targets: true },
  airElemental: { name: "Air Elemental", typeLine: "Creature, Elemental", manaCost: "{3}{U}{U}", rulesText: "Flying", img: sf("8/1/81ac7bdf-a722-4bed-b480-a1c2f80c5d64.jpg?1783908780"), pt: ["4", "4"] },
  champion: { name: "Champion of Wits", typeLine: "Creature, Snake Wizard", manaCost: "{2}{U}", rulesText: "When this creature enters, you may draw cards equal to its power. If you do, discard two cards.", img: sf("4/8/489e339b-3bc6-4221-9734-d796b65910d2.jpg?1783923284"), pt: ["2", "1"] },
  grizzly: { name: "Grizzly Bears", typeLine: "Creature, Bear", manaCost: "{1}{G}", rulesText: "", img: sf("4/0/409f9b88-f03e-40b6-9883-68c14c37c0de.jpg?1783943001"), pt: ["2", "2"] },
  elves: { name: "Llanowar Elves", typeLine: "Creature, Elf Druid", manaCost: "{G}", rulesText: "{T}: Add {G}.", img: sf("6/a/6a0b230b-d391-4998-a3f7-7b158a0ec2cd.jpg?1783909057"), pt: ["1", "1"] },
  hillGiant: { name: "Hill Giant", typeLine: "Creature, Giant", manaCost: "{3}{R}", rulesText: "", img: sf("1/4/14c2be6a-9ca6-4d3a-8dd0-db4ea40799f8.jpg?1783943018"), pt: ["3", "3"] },
  drake: { name: "Drake", typeLine: "Token Creature, Drake", manaCost: "", rulesText: "Flying", img: sf("1/6/1659d2ee-1831-4ba1-a08d-03af31c9a043.jpg?1783929499"), pt: ["2", "2"], token: true },
  treasure: { name: "Treasure", typeLine: "Token Artifact, Treasure", manaCost: "", rulesText: "{T}, Sacrifice this token: Add one mana of any color.", img: sf("1/b/1be23c27-d8b6-4f59-8ab8-9ce80e9e29dd.jpg?1783922960"), token: true },
  soldier: { name: "Human Soldier", typeLine: "Token Creature, Human Soldier", manaCost: "", rulesText: "", img: sf("6/0/6007af81-4541-4b55-90ea-03d365362ae5.jpg?1785497653"), pt: ["1", "1"], token: true },
  plains: { name: "Plains", typeLine: "Basic Land, Plains", manaCost: "", rulesText: "{T}: Add {W}.", img: sf("0/9/09ac862f-0a51-44dd-b86f-9412b8218b13.jpg?1791578423") },
  foundry: { name: "Sacred Foundry", typeLine: "Land, Mountain Plains", manaCost: "", rulesText: "{T}: Add {R} or {W}.", img: sf("a/7/a7758cc6-4e18-48a5-8720-5f42b5cd9d31.jpg?1784036842") },
  shapeshifter: { name: "Shapeshifter", typeLine: "Token Creature, Shapeshifter", manaCost: "", rulesText: "Changeling (This token is every creature type.)", img: sf("0/4/049048af-9945-4b73-9aa3-7f09bf4c22b3.jpg?1783902814"), pt: ["3", "2"], token: true },
} satisfies Record<string, Raw>;

export type CardKey = keyof typeof CARDS;

/** Whether casting this card asks for a target (the "only for spells with targets" confirm setting). */
export function hasTargets(object: GameObject | undefined): boolean {
  if (!object) return false;
  return Object.values(CARDS).some((raw) => raw.name === object.name && "targets" in raw && raw.targets === true);
}

export const ME: SeatId = "1";
export const OPP: SeatId = "2";
export const NAMES: Record<SeatId, string> = { "1": "Corin", "2": "Maren" };

// ---- What only the table decides: the lab's ui part of a step ----

export interface Hit {
  id: string;
  kind: "damage" | "dies" | "new" | "draw" | "bounce";
  amount?: number;
}

export interface StepUi {
  /** idle: nothing under way. chosen: a card is picked and waits for its confirm. casting: a spell is being put
   *  together (modes, targets, payment). stack: something waits on the stack. wait: an opponent is deciding.
   *  result: something just resolved. */
  phase: "idle" | "chosen" | "casting" | "stack" | "wait" | "result" | "discard";
  /** The card picked and not yet confirmed. */
  chosen?: string;
  /** The card being cast: it waits at the casting spot above the hand while its choices are made. */
  casting?: GameObject;
  /** What the spell being cast will do, already decided (a mode, a target), shown under it. */
  castNote?: string;
  castTargets?: string[];
  /** Mana still to pay for the spell being cast. */
  left?: string;
  /** Something that just happened, to announce: a trigger, an opponent's response. */
  announce?: { source: string; kind: "trigger" | "response" | "cast"; title: string; text: string };
  /** Shown when a quiet trigger resolved without asking (the brief setting). */
  brief?: { source: string; title: string; text: string };
  /** What just resolved, and what it did. */
  resolved?: GameObject;
  result?: { text: string; hits: Hit[]; life?: Partial<Record<SeatId, number>> };
  /** An opponent is deciding. */
  waitingFor?: SeatId;
  /** Take-back: undo while casting; ask after something resolved; then asked, approved or declined. */
  undo?: "cast" | "ask" | "asked" | "approved";
  /** Mode names of a trigger on the stack, for the explanation. */
  modes?: string[];
  /** The pile whose menu is open (any id in it). */
  menu?: string;
  /** A trigger the brief setting resolves without asking: skipped, and the next step announces it. */
  quiet?: boolean;
}

export interface Step {
  label: string;
  /** For the lab: what this step shows. Outside the board. */
  caption: string;
  you: SeatId;
  state: TableState;
  prompt: Prompt | null;
  ui: StepUi;
  /** Event to label of the step it leads to. "next" is the following step. */
  go: Record<string, string>;
  /** Moves on by itself after this many milliseconds (an opponent deciding). */
  auto?: number;
}

// ---- A small imperative builder: change the game, then snap a step ----

type Zone = "hand" | "battlefield" | "graveyard" | "exile";

class Game {
  objects: Record<string, GameObject> = {};
  zones: Record<SeatId, Record<Zone, string[]>> = { "1": { hand: [], battlefield: [], graveyard: [], exile: [] }, "2": { hand: [], battlefield: [], graveyard: [], exile: [] } };
  library: Record<SeatId, number> = { "1": 48, "2": 51 };
  hidden: Record<SeatId, number> = { "1": 0, "2": 4 };
  life: Record<SeatId, number> = { "1": 20, "2": 20 };
  stack: GameObject[] = [];
  combat: TableState["combat"] = [];
  pool: Partial<Record<"W" | "U" | "B" | "R" | "G" | "C", number>> = {};
  turn = 6;
  phase: TableState["phase"] = "main1";
  stepName = "Main";
  active: SeatId = ME;
  steps: Step[] = [];
  private serial = 0;

  add(seat: SeatId, zone: Zone, key: CardKey, patch: Partial<GameObject> = {}): string {
    const raw: Raw = CARDS[key];
    this.serial += 1;
    const id = `${key}-${seat}-${this.serial}`;
    this.objects[id] = {
      id,
      name: raw.name,
      faceDown: false,
      kind: raw.token ? "token" : "card",
      typeLine: raw.typeLine,
      manaCost: raw.manaCost,
      rulesText: raw.rulesText,
      power: raw.pt?.[0] ?? null,
      toughness: raw.pt?.[1] ?? null,
      basePower: raw.pt?.[0] ?? null,
      baseToughness: raw.pt?.[1] ?? null,
      loyalty: raw.loyalty ?? null,
      owner: seat,
      controller: seat,
      tapped: false,
      summoningSick: false,
      counters: {},
      damage: 0,
      attachedTo: null,
      targets: [],
      isCommander: false,
      image: { setCode: "", collectorNumber: "", normal: raw.img, artCrop: null, back: null },
      canAct: false,
      ...patch,
    };
    this.zones[seat][zone].push(id);
    return id;
  }

  where(id: string): [SeatId, Zone] | null {
    for (const seat of Object.keys(this.zones))
      for (const zone of Object.keys(this.zones[seat]) as Zone[]) if (this.zones[seat][zone].includes(id)) return [seat, zone];
    return null;
  }

  move(id: string, zone: Zone, seat?: SeatId) {
    const at = this.where(id);
    if (at) this.zones[at[0]][at[1]] = this.zones[at[0]][at[1]].filter((one) => one !== id);
    this.zones[seat ?? this.objects[id].owner][zone].push(id);
    if (zone !== "battlefield") Object.assign(this.objects[id], { tapped: false, damage: 0 });
  }

  /** Takes a card out of every zone (it is being cast). */
  lift(id: string): GameObject {
    const at = this.where(id);
    if (at) this.zones[at[0]][at[1]] = this.zones[at[0]][at[1]].filter((one) => one !== id);
    return { ...this.objects[id] };
  }

  set(id: string, patch: Partial<GameObject>) {
    Object.assign(this.objects[id], patch);
  }

  /** A spell or ability on the stack, made from a card. */
  onStack(from: string, patch: Partial<GameObject> = {}): GameObject {
    const object = { ...this.objects[from], id: `stack-${from}-${this.stack.length}-${this.serial++}`, ...patch };
    this.stack.unshift(object);
    return object;
  }

  ability(source: string, text: string, patch: Partial<GameObject> = {}): GameObject {
    const card = this.objects[source];
    const object: GameObject = { ...card, id: `ab-${source}-${this.serial++}`, kind: "ability", typeLine: "Triggered ability", manaCost: "", rulesText: text, power: null, toughness: null, loyalty: null, counters: {}, damage: 0, tapped: false, ...patch };
    this.stack.unshift(object);
    return object;
  }

  state(you: SeatId, canAct: string[]): TableState {
    const seat = (id: SeatId) => {
      const obj = (one: string) => ({ ...this.objects[one], canAct: id === you && canAct.includes(one) });
      const hand = this.zones[id].hand.map(obj);
      return {
        id,
        name: NAMES[id],
        userId: null,
        connected: true,
        lost: false,
        life: this.life[id],
        counters: {},
        commanderDamage: {},
        manaPool: { W: 0, U: 0, B: 0, R: 0, G: 0, C: 0, ...(id === ME ? this.pool : {}) },
        handCount: hand.length + this.hidden[id],
        libraryCount: this.library[id],
        sleeve: null,
        playmat: null,
        hand: id === you ? hand : null,
        battlefield: this.zones[id].battlefield.map(obj),
        graveyard: this.zones[id].graveyard.map(obj),
        exile: this.zones[id].exile.map(obj),
        command: [],
      };
    };
    return {
      stage: "playing",
      turn: this.turn,
      phase: this.phase,
      step: this.stepName,
      activeSeat: this.active,
      prioritySeat: you,
      seats: [seat(ME), seat(OPP)],
      stack: this.stack.map((one) => ({ ...one })),
      combat: this.combat.map((group) => ({ ...group, blockers: [...group.blockers] })),
    };
  }

  snap(spec: { label?: string; caption: string; you?: SeatId; prompt?: Prompt | null; ui?: StepUi; act?: string[]; go?: Record<string, string>; auto?: number }) {
    const you = spec.you ?? ME;
    const step: Step = {
      label: spec.label ?? String(this.steps.length),
      caption: spec.caption,
      you,
      state: JSON.parse(JSON.stringify(this.state(you, spec.act ?? []))),
      prompt: spec.prompt ?? null,
      ui: JSON.parse(JSON.stringify(spec.ui ?? { phase: "idle" })),
      go: spec.go ?? {},
      auto: spec.auto,
    };
    if (step.state.prioritySeat !== you || !spec.prompt) step.state.prioritySeat = spec.ui?.waitingFor ?? you;
    this.steps.push(step);
    return step;
  }
}

let promptSerial = 0;
const pid = () => `p${++promptSerial}`;
const base = (text: string, source: string | null, cancellable = false) => ({ id: pid(), text, source, cancellable });
const priority = (text: string, source: string | null = null): Prompt => ({ ...base(text, source), kind: "priority", canPass: true, passUntil: ["stackEmpty", "endOfTurn"] });

// ---- Scene 1: cast a spell, pay with a dual land, a trigger, a response, two resolutions, a take-back ----

function castScene(): Step[] {
  const g = new Game();
  const talrand = g.add(ME, "battlefield", "talrand");
  const vents = g.add(ME, "battlefield", "steamVents");
  const islandA = g.add(ME, "battlefield", "island");
  const islandB = g.add(ME, "battlefield", "island");
  g.add(ME, "battlefield", "mountain", { tapped: true });
  g.add(ME, "battlefield", "signet", { tapped: true });
  const abrade = g.add(ME, "hand", "abrade");
  const opt = g.add(ME, "hand", "opt");
  g.add(ME, "hand", "counterspell");
  g.add(ME, "hand", "shivan");
  const brainstorm = g.add(ME, "hand", "brainstorm");
  const islandC = g.add(ME, "hand", "island");
  g.add(ME, "graveyard", "bolt");
  const bears = g.add(OPP, "battlefield", "grizzly");
  const elves = g.add(OPP, "battlefield", "elves");
  const giant = g.add(OPP, "battlefield", "hillGiant");
  g.add(OPP, "battlefield", "rootbound", { tapped: true });
  g.add(OPP, "battlefield", "forest", { tapped: true });
  g.add(OPP, "battlefield", "forest");
  const oppMountain = g.add(OPP, "battlefield", "mountain");
  const shock = g.add(OPP, "hand", "shock");
  g.hidden[OPP] = 3;

  const playable = [abrade, opt, brainstorm, islandC];
  const start = JSON.parse(JSON.stringify(g)) as Game;

  g.snap({ label: "start", caption: "Your main phase. Abrade is the scripted card: click it, hold it, or drag it onto the battlefield, depending on the Play setting.", prompt: priority("Your main phase"), act: playable, go: { [`card:${abrade}`]: "chosen", [`drop:${abrade}`]: "mode", [`hold:${abrade}`]: "mode" } });
  g.snap({ label: "chosen", caption: "Abrade is picked, not cast. Nothing has happened yet: confirm it (Enter), or cancel (Esc) and it goes back to the hand.", prompt: priority("Your main phase"), act: playable, ui: { phase: "chosen", chosen: abrade }, go: { confirm: "mode", field: "mode", cancel: "start", [`card:${abrade}`]: "start" } });

  const cast = g.lift(abrade);
  const modePrompt: Prompt = { ...base("Choose one", abrade, true), kind: "choice", min: 1, max: 1, options: [{ key: "1", label: "Abrade deals 3 damage to target creature." }, { key: "2", label: "Destroy target artifact." }] };
  g.snap({ label: "mode", caption: "Casting. Abrade waits at the casting spot above the hand; its two modes are the first question.", prompt: modePrompt, ui: { phase: "casting", casting: cast, undo: "cast" }, go: { "answer:1": "target", cancel: "start", undo: "start" } });

  const targetPrompt: Prompt = { ...base("Choose target creature", abrade, true), kind: "pick", min: 1, max: 1, objects: [bears, elves, giant, talrand], seats: [], optional: false, shown: [] };
  g.snap({ label: "target", caption: "Target. The creatures that can be chosen are lit; the instruction sits where the eye already is.", prompt: targetPrompt, ui: { phase: "casting", casting: cast, castNote: "3 damage to target creature", undo: "cast" }, go: { [`pick:${bears}`]: "pay", cancel: "start", undo: "mode" } });

  const manaPrompt: Prompt = { ...base("Pay {1}{R}", abrade, true), kind: "mana", cost: "{1}{R}", payable: [vents, islandA, islandB], pool: [] };
  g.snap({ label: "pay", caption: "Paying. Steam Vents is the only red source left: tap it.", prompt: manaPrompt, ui: { phase: "casting", casting: cast, castNote: "3 damage to Grizzly Bears", castTargets: [bears], left: "{1}{R}", undo: "cast" }, go: { [`card:${vents}`]: "colour", cancel: "start", undo: "target", auto: "afterColour" } });

  const colourPrompt: Prompt = { ...base("Add {U} or {R}", vents, true), kind: "choice", min: 1, max: 1, options: [{ key: "U", label: "Add {U}" }, { key: "R", label: "Add {R}" }] };
  g.snap({ label: "colour", caption: "A land with two colours asks which one. This is the choice that used to open at the side of the screen.", prompt: colourPrompt, ui: { phase: "casting", casting: cast, castNote: "3 damage to Grizzly Bears", castTargets: [bears], left: "{1}{R}", undo: "cast" }, go: { "answer:R": "afterColour", cancel: "pay", undo: "pay" } });

  g.set(vents, { tapped: true });
  const manaRest: Prompt = { ...base("Pay {1}", abrade, true), kind: "mana", cost: "{1}", payable: [islandA, islandB], pool: [] };
  g.snap({ label: "afterColour", caption: "{R} paid. One generic left: tap an Island (or Pay automatically).", prompt: manaRest, ui: { phase: "casting", casting: cast, castNote: "3 damage to Grizzly Bears", castTargets: [bears], left: "{1}", undo: "cast" }, go: { [`card:${islandA}`]: "cast", [`card:${islandB}`]: "cast", auto: "cast", cancel: "start", undo: "pay" } });

  g.set(islandA, { tapped: true });
  const spell = g.onStack(abrade, { kind: "spell", targets: [bears], rulesText: "Abrade deals 3 damage to target creature." });
  const trigger = g.ability(talrand, "Create a 2/2 blue Drake creature token with flying.");
  g.snap({ label: "cast", caption: "Abrade is cast and Talrand triggers on top of it. A trigger with nothing to decide: with Quiet triggers set to Brief, this step and the next are skipped.", prompt: priority("Talrand's trigger is on the stack", talrand), act: [opt], ui: { phase: "stack", announce: { source: talrand, kind: "trigger", title: "Talrand, Sky Summoner triggers", text: "Create a 2/2 Drake with flying" }, quiet: true }, go: { pass: "next" } });
  g.snap({ caption: "You passed. Maren may respond to the trigger.", prompt: null, ui: { phase: "wait", waitingFor: OPP, quiet: true }, go: { next: "next" }, auto: 1600 });

  g.stack.shift();
  const drake = g.add(ME, "battlefield", "drake", { summoningSick: true });
  g.snap({ label: "drake", caption: "The trigger resolved: the Drake appears, marked as new. Abrade is still waiting.", prompt: priority("Abrade is on the stack", abrade), act: [opt], ui: { phase: "result", resolved: trigger, result: { text: "Talrand made a 2/2 Drake with flying.", hits: [{ id: drake, kind: "new" }] }, brief: { source: talrand, title: "Talrand, Sky Summoner", text: "Made a 2/2 Drake with flying" } }, go: { pass: "next" } });
  g.snap({ caption: "Waiting for Maren to respond to Abrade.", prompt: null, ui: { phase: "wait", waitingFor: OPP }, go: { next: "next" }, auto: 1600 });

  g.move(shock, "graveyard");
  g.set(oppMountain, { tapped: true });
  g.zones[OPP].graveyard = g.zones[OPP].graveyard.filter((one) => one !== shock);
  const shockSpell = g.onStack(shock, { kind: "spell", targets: [talrand], controller: OPP });
  g.snap({ label: "response", caption: "Maren responds with Shock on Talrand. It goes on top and resolves first; you can respond again or let it resolve.", prompt: priority("Maren cast Shock", shockSpell.id), act: [opt], ui: { phase: "stack", announce: { source: shockSpell.id, kind: "response", title: "Maren responds", text: "Shock: 2 damage to Talrand, Sky Summoner" } }, go: { pass: "next" } });

  g.stack.shift();
  g.zones[OPP].graveyard.push(shock);
  g.set(talrand, { damage: 2 });
  g.snap({ label: "shockResolves", caption: "Shock resolved: 2 damage, Talrand dies. The effect is shown on Talrand itself and in one line at the spotlight.", prompt: priority("Abrade is on the stack", abrade), act: [opt], ui: { phase: "result", resolved: shockSpell, result: { text: "Shock dealt 2 damage to Talrand. Talrand died.", hits: [{ id: talrand, kind: "damage", amount: 2 }, { id: talrand, kind: "dies" }] } }, go: { pass: "next" } });
  g.move(talrand, "graveyard");
  g.snap({ caption: "Waiting for Maren to respond to Abrade.", prompt: null, ui: { phase: "wait", waitingFor: OPP }, go: { next: "next" }, auto: 1600 });

  g.stack.shift();
  g.set(bears, { damage: 3 });
  g.zones[ME].graveyard.push(abrade);
  g.snap({ label: "resolved", caption: "Abrade resolved: 3 damage to Grizzly Bears, which dies. Ask to take back is open for a few seconds.", prompt: priority("Your main phase"), act: [opt, brainstorm, islandC, drake], ui: { phase: "result", resolved: spell, result: { text: "Abrade dealt 3 damage to Grizzly Bears. Grizzly Bears died.", hits: [{ id: bears, kind: "damage", amount: 3 }, { id: bears, kind: "dies" }] }, undo: "ask" }, go: { ask: "asked", pass: "end" } });
  g.move(bears, "graveyard");
  g.snap({ label: "asked", caption: "You asked to take Abrade back. The game waits for each opponent's answer, shown per player.", prompt: null, ui: { phase: "wait", waitingFor: OPP, undo: "asked" }, go: { next: "theirView" }, auto: 1800 });
  g.snap({ label: "theirView", you: OPP, caption: "What Maren sees: the request, what it would undo, and Allow or Refuse.", prompt: { ...base("Corin asks to take back Abrade. That undoes everything since it was cast: Talrand's Drake, your Shock and Abrade's 3 damage.", null), kind: "yesNo", yes: "Allow", no: "Refuse" }, ui: { phase: "idle" }, go: { yes: "approved", no: "end" } });

  // Back to the start, as the take-back would leave it.
  const back = Object.assign(new Game(), JSON.parse(JSON.stringify(start)));
  back.steps = g.steps;
  back.snap({ label: "approved", caption: "Maren allowed it. The game is back to before Abrade was cast, and it is in your hand again.", prompt: priority("Your main phase"), act: playable, ui: { phase: "idle", undo: "approved" }, go: { [`card:${abrade}`]: "chosen" } });
  g.snap({ label: "end", caption: "End of the scripted sequence.", prompt: priority("Your main phase"), act: [opt, brainstorm, islandC], ui: { phase: "idle" }, go: {} });
  return g.steps;
}

// ---- Scene 2: Black Market Connections, from its controller's side and from the opponent's ----

export const BMC_MODES = [
  { key: "sell", name: "Sell Contraband", label: "Sell Contraband: create a Treasure token. You lose 1 life.", life: 1 },
  { key: "buy", name: "Buy Information", label: "Buy Information: draw a card. You lose 2 life.", life: 2 },
  { key: "hire", name: "Hire a Mercenary", label: "Hire a Mercenary: create a 3/2 Shapeshifter token with changeling. You lose 3 life.", life: 3 },
] as const;

export interface Memo {
  modes: string[];
  jace: string;
}
export const MEMO: Memo = { modes: ["sell", "buy"], jace: "plus2" };

function bmcGame() {
  const g = new Game();
  g.phase = "main1";
  g.stepName = "Main";
  const bmc = g.add(ME, "battlefield", "bmc");
  g.add(ME, "battlefield", "wateryGrave");
  g.add(ME, "battlefield", "swamp");
  g.add(ME, "battlefield", "island");
  g.add(ME, "battlefield", "mountain");
  g.add(ME, "battlefield", "solRing");
  g.add(ME, "battlefield", "airElemental");
  g.add(ME, "hand", "counterspell");
  g.add(ME, "hand", "opt");
  g.add(ME, "hand", "shivan");
  g.add(ME, "hand", "brainstorm");
  g.add(ME, "hand", "swamp");
  g.add(OPP, "battlefield", "grizzly");
  g.add(OPP, "battlefield", "hillGiant");
  g.add(OPP, "battlefield", "rootbound");
  g.add(OPP, "battlefield", "forest");
  g.add(OPP, "battlefield", "forest");
  g.add(OPP, "battlefield", "mountain");
  return { g, bmc };
}

function applyModes(g: Game, modes: string[]) {
  const hits: Hit[] = [];
  let life = 0;
  if (modes.includes("sell")) hits.push({ id: g.add(ME, "battlefield", "treasure"), kind: "new" });
  if (modes.includes("buy")) hits.push({ id: g.add(ME, "hand", "fof"), kind: "draw" });
  if (modes.includes("hire")) hits.push({ id: g.add(ME, "battlefield", "shapeshifter", { summoningSick: true }), kind: "new" });
  for (const mode of BMC_MODES) if (modes.includes(mode.key)) life += mode.life;
  g.life[ME] -= life;
  g.library[ME] -= modes.includes("buy") ? 1 : 0;
  return { hits, life };
}

function modeNames(modes: string[]) {
  return BMC_MODES.filter((mode) => modes.includes(mode.key)).map((mode) => mode.name);
}

function resultText(modes: string[], who: string) {
  const parts: string[] = [];
  if (modes.includes("sell")) parts.push("a Treasure");
  if (modes.includes("hire")) parts.push("a 3/2 Shapeshifter");
  const made = parts.length ? `made ${parts.join(" and ")}` : "";
  const drew = modes.includes("buy") ? "drew a card" : "";
  const life = BMC_MODES.filter((mode) => modes.includes(mode.key)).reduce((sum, mode) => sum + mode.life, 0);
  return `${who} ${[made, drew].filter(Boolean).join(", ")} and lost ${life} life.`;
}

function bmcScene(memo: Memo): Step[] {
  const { g, bmc } = bmcGame();
  const choose: Prompt = { ...base("Black Market Connections: choose one or more", bmc), kind: "choice", min: 1, max: 3, options: BMC_MODES.map((mode) => ({ key: mode.key, label: mode.label })) };
  g.snap({ label: "choose", caption: "Your first main phase begins and Black Market Connections triggers. All three modes in one picker, with the life they cost added up, instead of one question per mode.", prompt: choose, ui: { phase: "casting", announce: { source: bmc, kind: "trigger", title: "Black Market Connections triggers", text: "At the beginning of your first main phase, choose one or more" } }, go: { modes: "stack" } });
  const names = modeNames(memo.modes);
  const ability = g.ability(bmc, names.join(". ") + ".", { targets: [] });
  g.snap({ label: "stack", caption: "The trigger is on the stack with your modes. You hold priority first; with Quiet triggers set to Brief your own pass is skipped.", prompt: priority("Black Market Connections is on the stack", bmc), act: [g.zones[ME].hand[0], g.zones[ME].hand[1]], ui: { phase: "stack", modes: names, quiet: true }, go: { pass: "next" } });
  g.snap({ label: "wait", caption: "Waiting for Maren. She sees the trigger and its modes and can respond or pass (see the opponent's view scene).", prompt: null, ui: { phase: "wait", waitingFor: OPP, modes: names }, go: { next: "next" }, auto: 1800 });
  g.stack.shift();
  const { hits, life } = applyModes(g, memo.modes);
  g.snap({ label: "resolved", caption: "It resolves: each mode happens where it lands: the Treasure on the battlefield, the card into your hand, the life loss on your total.", prompt: priority("Your main phase"), act: [g.zones[ME].hand[0], g.zones[ME].hand[1]], ui: { phase: "result", resolved: ability, result: { text: resultText(memo.modes, "You"), hits, life: { [ME]: -life } }, brief: { source: bmc, title: "Black Market Connections", text: resultText(memo.modes, "You") } }, go: {} });
  return g.steps;
}

function bmcOpponentScene(memo: Memo): Step[] {
  const { g, bmc } = bmcGame();
  g.add(OPP, "hand", "shock");
  g.add(OPP, "hand", "grizzly");
  g.add(OPP, "hand", "forest");
  g.hidden[OPP] = 0;
  g.hidden[ME] = 0;
  const names = modeNames(memo.modes);
  const ability = g.ability(bmc, names.join(". ") + ".", { targets: [] });
  const shock = g.zones[OPP].hand[0];
  g.snap({ label: "respond", you: OPP, caption: "Maren's view: Corin's trigger is about to resolve. It says whose it is, which modes were chosen, and that this is her chance to respond (Shock is lit) or let it resolve.", prompt: priority("Black Market Connections (Corin) is about to resolve", bmc), act: [shock], ui: { phase: "stack", modes: names, announce: { source: bmc, kind: "trigger", title: "Corin's Black Market Connections", text: names.join(", ") } }, go: { pass: "next" } });
  g.stack.shift();
  const { hits, life } = applyModes(g, memo.modes);
  g.snap({ label: "theyResolved", you: OPP, caption: "It resolves on Corin's side: the new Treasure, the card going into Corin's hand (a count), and Corin's life total dropping.", prompt: null, ui: { phase: "result", waitingFor: ME, resolved: ability, result: { text: resultText(memo.modes, "Corin"), hits: hits.filter((hit) => hit.kind !== "draw"), life: { [ME]: -life } } }, go: {} });
  void bmc;
  return g.steps;
}

// ---- Scene 3: abilities at the card (a planeswalker with several) ----

export const JACE_ABILITIES = [
  { key: "plus2", label: "+2: Look at the top card of target player's library. You may put it on the bottom.", target: "seat" },
  { key: "zero", label: "0: Draw three cards, then put two from your hand on top of your library.", target: null },
  { key: "minus1", label: "−1: Return target creature to its owner's hand.", target: "creature" },
] as const;

function jaceScene(memo: Memo): Step[] {
  const g = new Game();
  const jace = g.add(ME, "battlefield", "jace", { counters: { loyalty: 3 } });
  g.add(ME, "battlefield", "island");
  g.add(ME, "battlefield", "island");
  g.add(ME, "battlefield", "steamVents");
  const signet = g.add(ME, "battlefield", "signet");
  g.add(ME, "battlefield", "airElemental");
  g.add(ME, "hand", "counterspell");
  g.add(ME, "hand", "opt");
  g.add(ME, "hand", "shivan");
  const bears = g.add(OPP, "battlefield", "grizzly");
  const giant = g.add(OPP, "battlefield", "hillGiant");
  g.add(OPP, "battlefield", "forest");
  g.add(OPP, "battlefield", "forest");
  g.add(OPP, "battlefield", "rootbound");
  g.snap({ label: "start", caption: "Jace has three abilities you can use now. Click Jace (or Arcane Signet, which asks for a colour).", prompt: priority("Your main phase"), act: [jace, signet], go: { [`card:${jace}`]: "abilities", [`card:${signet}`]: "signet" } });
  // Arcane Signet: a colour choice at an artifact, before Jace is used.
  const colour: Prompt = { ...base("Add one mana", signet, true), kind: "choice", min: 1, max: 1, options: [{ key: "U", label: "Add {U}" }, { key: "R", label: "Add {R}" }, { key: "B", label: "Add {B}" }] };
  g.snap({ label: "signet", caption: "Arcane Signet: three colours to choose from, at the Signet.", prompt: colour, ui: { phase: "casting" }, go: { "answer:U": "start", "answer:R": "start", "answer:B": "start", cancel: "start" } });
  const abilities: Prompt = { ...base("Choose an ability", jace, true), kind: "choice", min: 1, max: 1, options: JACE_ABILITIES.map((one) => ({ key: one.key, label: one.label })) };
  g.snap({ label: "abilities", caption: "The ability list opens at Jace, not at the side.", prompt: abilities, ui: { phase: "casting" }, go: { "answer:plus2": "target", "answer:zero": "onStack", "answer:minus1": "target", cancel: "start" } });
  const chosen = JACE_ABILITIES.find((one) => one.key === memo.jace) ?? JACE_ABILITIES[0];
  if (chosen.target) {
    const pick: Prompt = chosen.target === "seat" ? { ...base("Choose target player", jace, true), kind: "pick", min: 1, max: 1, objects: [], seats: [ME, OPP], optional: false, shown: [] } : { ...base("Choose target creature", jace, true), kind: "pick", min: 1, max: 1, objects: [bears, giant], seats: [], optional: false, shown: [] };
    g.snap({ label: "target", caption: "Its target: players or creatures light up where they are.", prompt: pick, ui: { phase: "casting", undo: "cast" }, go: { [`pick:${OPP}`]: "onStack", [`pick:${ME}`]: "onStack", [`pick:${bears}`]: "onStack", [`pick:${giant}`]: "onStack", cancel: "start", undo: "abilities" } });
  } else g.snap({ label: "target", caption: "No target for this one.", prompt: null, ui: { phase: "idle" }, go: { next: "onStack" } });
  g.set(jace, { counters: { loyalty: chosen.key === "plus2" ? 5 : chosen.key === "minus1" ? 2 : 3 } });
  g.ability(jace, chosen.label.replace(/^[^:]+: /, ""), { typeLine: "Activated ability", targets: chosen.target === "seat" ? [OPP] : chosen.target ? [bears] : [] });
  g.snap({ label: "onStack", caption: "The ability is on the stack, waiting for Maren.", prompt: null, ui: { phase: "wait", waitingFor: OPP }, go: {} });
  return g.steps;
}

// ---- Scene 4: too many cards in hand, and discarding down to seven ----

function discardScene(): Step[] {
  const g = new Game();
  g.phase = "main2";
  g.stepName = "Main 2";
  g.add(ME, "battlefield", "island");
  g.add(ME, "battlefield", "island");
  g.add(ME, "battlefield", "steamVents", { tapped: true });
  g.add(ME, "battlefield", "mountain", { tapped: true });
  g.add(ME, "battlefield", "talrand");
  const hand = (["opt", "counterspell", "shivan", "brainstorm", "island", "fof", "bolt", "electrolyze", "airElemental"] as CardKey[]).map((key) => g.add(ME, "hand", key));
  g.add(OPP, "battlefield", "grizzly");
  g.add(OPP, "battlefield", "forest");
  g.add(OPP, "battlefield", "forest");
  g.snap({ label: "over", caption: "Nine cards in hand during your second main phase: the count shows it and warns before the turn ends.", prompt: priority("Your second main phase"), act: [hand[0], hand[1], hand[4]], go: { pass: "next" } });
  g.phase = "ending";
  g.stepName = "Cleanup";
  const pick: Prompt = { ...base("Discard down to seven: choose 2 cards", null), kind: "pick", min: 2, max: 2, objects: hand, seats: [], optional: false, shown: [] };
  g.snap({ label: "discard", caption: "Cleanup: choose 2 cards to discard. The prompt says how many, counts as you choose, and confirms only at 2.", prompt: pick, ui: { phase: "discard" }, go: { picks: "next" } });
  g.move(hand[4], "graveyard");
  g.move(hand[8], "graveyard");
  g.snap({ label: "done", caption: "Discarded. Seven in hand, and the warning is gone.", prompt: null, ui: { phase: "result", waitingFor: OPP, result: { text: "You discarded Island and Air Elemental.", hits: [] } }, go: {} });
  return g.steps;
}

// ---- Scene 5: many tokens, stacked or spread ----

function tokensScene(): Step[] {
  const g = new Game();
  g.turn = 9;
  const treasures = Array.from({ length: 7 }, () => g.add(ME, "battlefield", "treasure"));
  const soldiers = Array.from({ length: 12 }, (_, at) => g.add(ME, "battlefield", "soldier", { tapped: at >= 9 }));
  const shifters = Array.from({ length: 3 }, (_, at) => g.add(ME, "battlefield", "shapeshifter", at === 2 ? { counters: { "+1/+1": 1 }, power: "4", toughness: "3" } : {}));
  g.add(ME, "battlefield", "plains");
  g.add(ME, "battlefield", "plains");
  g.add(ME, "battlefield", "foundry", { tapped: true });
  g.add(ME, "battlefield", "mountain", { tapped: true });
  g.add(ME, "hand", "bolt");
  g.add(ME, "hand", "shock");
  g.add(ME, "hand", "plains");
  g.add(OPP, "battlefield", "grizzly");
  g.add(OPP, "battlefield", "hillGiant");
  g.add(OPP, "battlefield", "forest");
  g.add(OPP, "battlefield", "forest");
  g.add(OPP, "battlefield", "rootbound");
  const act = [...treasures, g.zones[ME].hand[0]];
  g.snap({ label: "piles", caption: "7 Treasures, 12 Human Soldiers (3 tapped), 3 Shapeshifters, one with a +1/+1 counter. Identical tokens share a pile; the tapped Soldiers and the Shapeshifter with a counter stand apart. Token stacks and Pile look are in Tokens. Top-down view only.", prompt: priority("Your main phase"), act, go: { [`card:${treasures[0]}`]: "treasure", menu: "menu" } });
  g.snap({ label: "menu", caption: "Right-click or long-press a pile: its count and what is in it, and Spread this pile or Stack identical. Only your view changes, never the game.", prompt: priority("Your main phase"), act, ui: { phase: "idle", menu: soldiers[0] }, go: { [`card:${treasures[0]}`]: "treasure" } });
  const colour: Prompt = { ...base("Treasure: add one mana of any color", treasures[0], true), kind: "choice", min: 1, max: 1, options: ["W", "U", "B", "R", "G"].map((key) => ({ key, label: `Add {${key}}` })) };
  g.snap({ label: "treasure", caption: "Click the Treasure pile: one Treasure is sacrificed for mana. The colour is chosen at the pile.", prompt: colour, ui: { phase: "casting" }, go: { "answer:W": "spent", "answer:U": "spent", "answer:B": "spent", "answer:R": "spent", "answer:G": "spent", cancel: "piles" } });
  g.move(treasures[0], "graveyard");
  g.zones[ME].graveyard = g.zones[ME].graveyard.filter((one) => one !== treasures[0]);
  g.pool = { R: 1 };
  g.snap({ label: "spent", caption: "One Treasure left the pile (7 to 6) and {R} is in your pool.", prompt: priority("Your main phase"), act: [...treasures.slice(1), g.zones[ME].hand[0]], ui: { phase: "result", result: { text: "You sacrificed a Treasure for {R}.", hits: [{ id: treasures[0], kind: "dies" }] } }, go: { pass: "attack" } });
  g.pool = {};
  g.phase = "combat";
  g.stepName = "Declare attackers";
  const can = [...soldiers.slice(0, 9), ...shifters];
  const attackers: Prompt = { ...base("Declare attackers", null), kind: "attackers", canAttack: can, defenders: [OPP] };
  g.snap({ label: "attack", caption: "Declare attackers: a pile gets a count stepper. Choose how many of the 9 untapped Soldiers attack, and Attack takes that many from the pile.", prompt: attackers, ui: { phase: "idle" }, go: { attack: "attacking" } });
  for (const id of soldiers.slice(0, 4)) g.set(id, { tapped: true });
  g.combat = soldiers.slice(0, 4).map((id) => ({ attacker: id, defending: OPP, blockers: [] }));
  g.snap({ label: "attacking", caption: "4 Soldiers attack: the pile split into 5 untapped, 3 tapped from before, and 4 attacking, which move forward.", prompt: null, ui: { phase: "wait", waitingFor: OPP }, go: {} });
  return g.steps;
}

export interface Scene {
  key: string;
  name: string;
  build: (memo: Memo) => Step[];
}

export const SCENES: Scene[] = [
  { key: "cast", name: "Cast a spell", build: castScene },
  { key: "bmc", name: "Black Market Connections", build: bmcScene },
  { key: "bmcOpp", name: "Same, opponent's view", build: bmcOpponentScene },
  { key: "jace", name: "Abilities and colours", build: jaceScene },
  { key: "discard", name: "Hand size", build: discardScene },
  { key: "tokens", name: "Token piles", build: tokensScene },
];

/** The world plate behind the board. */
export const PLATES = {
  drevan: { src: "/play/worlds/drevan/above.jpg", accent: "#f2b25c", hot: "#ff7a4a", deep: "18, 11, 8" },
  wasteland: { src: "/play/worlds/wasteland/above.jpg", accent: "#86e0d4", hot: "#ff6a4a", deep: "5, 10, 13" },
} as const;
