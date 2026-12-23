import assert from "node:assert/strict";
import { test } from "node:test";
import { createMockAdapter } from "./mockAdapter.ts";
import { MockGame } from "./mockGame.ts";
import type { Answer, ClientMessage, Prompt, ServerMessage, TableState } from "./protocol.ts";

/** Plays a game from the local seat: feeds every prompt to `decide` and keeps what came back. */
class Driver {
  game: MockGame;
  state!: TableState;
  prompt: Prompt | null = null;
  errors: string[] = [];
  logs: string[] = [];
  winners: string[] | null = null;
  kinds = new Set<string>();
  all: ServerMessage[] = [];

  constructor(seats: number, setup: "developed" | "fresh" = "developed", seed = 7) {
    this.game = new MockGame({ seats, setup, seed });
    this.take(this.game.start());
  }

  take(messages: ServerMessage[]): void {
    for (const message of messages) {
      this.all.push(message);
      if (message.t === "state") this.state = message.state;
      else if (message.t === "prompt") {
        this.prompt = message.prompt;
        if (message.prompt) this.kinds.add(message.prompt.kind);
      } else if (message.t === "error") this.errors.push(message.code);
      else if (message.t === "log") this.logs.push(message.text);
      else if (message.t === "over") this.winners = message.winners;
    }
  }

  send(message: ClientMessage): void {
    this.take(this.game.receive(message));
  }

  answer(answer: Answer): void {
    assert.ok(this.prompt, "a prompt is open");
    this.send({ t: "answer", id: this.prompt.id, answer });
  }

  get me() {
    return this.state.seats[0];
  }

  handCard(name: string) {
    const card = this.me.hand!.find((candidate) => candidate.name === name);
    assert.ok(card, `${name} is in hand`);
    return card;
  }

  /** Pays whatever mana prompt is open, source by source. */
  payAll(): void {
    while (this.prompt?.kind === "mana") {
      if (this.prompt.pool.length > 0) this.answer({ kind: "mana", pool: this.prompt.pool[0] });
      else this.answer({ kind: "mana", source: this.prompt.payable[0] });
    }
  }
}

/** A plain way to answer anything, used to push a game along. */
function simple(driver: Driver, wanted: Set<string>): void {
  const prompt = driver.prompt!;
  switch (prompt.kind) {
    case "mulligan":
      return driver.answer({ kind: "mulligan", keep: true });
    case "priority": {
      const playable = [...(driver.me.hand ?? []), ...driver.me.command].filter((card) => card.canAct);
      const next = playable.find((card) => wanted.has(card.name)) ?? playable.find((card) => card.typeLine.includes("Land"));
      if (next) {
        wanted.delete(next.name);
        return driver.answer({ kind: "act", object: next.id });
      }
      return driver.answer({ kind: "pass" });
    }
    case "mana":
      return driver.payAll();
    case "number":
      return driver.answer({ kind: "number", value: prompt.min });
    case "choice":
      return driver.answer({ kind: "choice", keys: [prompt.options[0].key] });
    case "yesNo":
      return driver.answer({ kind: "yesNo", value: true });
    case "pick": {
      const opponents = prompt.seats.filter((seat) => seat !== "0");
      const foreign = prompt.objects.filter((id) => !driver.me.battlefield.some((object) => object.id === id));
      const pool = [...foreign, ...opponents, ...prompt.objects, ...prompt.seats];
      return driver.answer({ kind: "pick", ids: [...new Set(pool)].slice(0, Math.max(prompt.min, Math.min(prompt.max, 2))) });
    }
    case "distribute": {
      const amounts: Record<string, number> = {};
      prompt.among.forEach((id, index) => (amounts[id] = prompt.min + (index === 0 ? prompt.total - prompt.min * prompt.among.length : 0)));
      return driver.answer({ kind: "distribute", amounts });
    }
    case "order":
      return driver.answer({ kind: "order", ids: [...prompt.objects].reverse() });
    case "attackers":
      return driver.answer({ kind: "attackers", attacks: [{ attacker: prompt.canAttack[0], defender: prompt.defenders[0] }] });
    case "blockers":
      return driver.answer({ kind: "blockers", blocks: [] });
    case "piles":
      return driver.answer({ kind: "piles", pile: 0 });
  }
}

const ALL_KINDS = ["mulligan", "priority", "mana", "pick", "yesNo", "choice", "number", "attackers", "blockers", "order", "distribute"];
// "piles" has its own test: it needs Fact or Fiction cast on purpose.

test("the opening is hello, a state, then the mulligan prompt", () => {
  const driver = new Driver(4);
  assert.deepEqual(driver.all[0], { t: "hello", protocol: 1, you: "0" });
  assert.equal(driver.all.findIndex((message) => message.t === "state") < driver.all.findIndex((message) => message.t === "prompt"), true);
  assert.equal(driver.prompt?.kind, "mulligan");
  assert.equal(driver.prompt?.kind === "mulligan" && driver.prompt.handSize, 7);
});

test("any seat count from two to eight, and nothing outside it", () => {
  for (const seats of [2, 3, 4, 5, 6, 7, 8]) assert.equal(new Driver(seats).state.seats.length, seats);
  assert.equal(new Driver(1).state.seats.length, 2);
  assert.equal(new Driver(40).state.seats.length, 8);
});

test("other hands are hidden, only counted", () => {
  const driver = new Driver(5);
  assert.equal(driver.me.hand?.length, 7);
  assert.equal(driver.me.handCount, 7);
  for (const seat of driver.state.seats.slice(1)) {
    assert.equal(seat.hand, null);
    assert.ok(seat.handCount > 0);
    assert.ok(seat.libraryCount > 0);
  }
});

test("a face-down card carries no name and no picture", () => {
  const hidden = new Driver(4).state.seats[1].battlefield.find((object) => object.faceDown);
  assert.ok(hidden);
  assert.equal(hidden.name, "");
  assert.equal(hidden.image, null);
});

test("every object id in a snapshot is unique", () => {
  const { state } = new Driver(8);
  const ids = [...state.stack, ...state.seats.flatMap((seat) => [...(seat.hand ?? []), ...seat.battlefield, ...seat.graveyard, ...seat.exile, ...seat.command])].map((object) => object.id);
  assert.equal(new Set(ids).size, ids.length);
});

test("the same options give the same game", () => {
  const a = new Driver(6, "developed", 21);
  const b = new Driver(6, "developed", 21);
  assert.deepEqual(a.all, b.all);
});

test("a game reaches every prompt kind in the protocol", () => {
  const driver = new Driver(4);
  const wanted = new Set(["Raging Goblin", "Champion of Wits", "Abrade", "Blaze", "Electrolyze", "Lightning Bolt"]);
  for (let step = 0; step < 400 && driver.prompt && !driver.winners; step += 1) {
    simple(driver, wanted);
    if (ALL_KINDS.every((kind) => driver.kinds.has(kind))) break;
  }
  assert.deepEqual(ALL_KINDS.filter((kind) => !driver.kinds.has(kind)), []);
  assert.deepEqual(driver.errors, []);
});

test("the first turn: targets, then the order of two triggers, then cards drawn", () => {
  const driver = new Driver(4);
  driver.answer({ kind: "mulligan", keep: true });
  assert.equal(driver.prompt?.kind, "pick");
  assert.equal(driver.state.stack.length, 2);
  assert.ok(driver.state.stack.every((object) => object.kind === "ability"));
  driver.answer({ kind: "pick", ids: ["2"] });
  assert.equal(driver.prompt?.kind, "order");
  const order = driver.prompt.kind === "order" ? driver.prompt.objects : [];
  const rage = driver.state.stack.find((object) => object.name === "Honden of Infinite Rage")!;
  assert.deepEqual(rage.targets, ["2"]);
  driver.answer({ kind: "order", ids: order });
  // Two shrines: two cards and two damage, then the card for the turn.
  assert.equal(driver.state.seats[2].life, 24);
  assert.equal(driver.me.hand?.length, 10);
  assert.equal(driver.prompt?.kind, "priority");
  assert.equal(driver.state.phase, "main1");
});

function toMain(seats: number): Driver {
  const driver = new Driver(seats);
  driver.answer({ kind: "mulligan", keep: true });
  driver.answer({ kind: "pick", ids: ["1"] });
  driver.answer({ kind: "order", ids: driver.prompt!.kind === "order" ? driver.prompt.objects : [] });
  return driver;
}

test("playing a land moves it to the battlefield under a new id, once a turn", () => {
  const driver = toMain(4);
  const land = driver.handCard("Mountain");
  assert.equal(land.canAct, true);
  const before = driver.me.battlefield.length;
  driver.answer({ kind: "act", object: land.id });
  assert.equal(driver.me.battlefield.length, before + 1);
  assert.equal(driver.me.battlefield.some((object) => object.id === land.id), false);
  assert.equal(driver.me.hand!.filter((card) => card.typeLine.includes("Land")).every((card) => !card.canAct), true);
});

test("casting asks for mana one source at a time and the spell sits on the stack meanwhile", () => {
  const driver = toMain(4);
  driver.answer({ kind: "act", object: driver.handCard("Champion of Wits").id });
  assert.equal(driver.prompt?.kind, "mana");
  assert.equal(driver.prompt.kind === "mana" && driver.prompt.cost, "{2}{U}");
  assert.equal(driver.state.stack[0].name, "Champion of Wits");
  assert.equal(driver.state.stack[0].kind, "spell");
  const island = driver.me.battlefield.find((object) => object.name === "Island")!;
  driver.answer({ kind: "mana", source: island.id });
  assert.equal(driver.prompt.kind === "mana" && driver.prompt.cost, "{2}");
  assert.equal(driver.me.battlefield.find((object) => object.id === island.id)!.tapped, true);
  driver.payAll();
  assert.equal(driver.prompt?.kind, "yesNo");
  assert.equal(driver.state.stack.length, 0);
  assert.ok(driver.me.battlefield.some((object) => object.name === "Champion of Wits" && object.summoningSick));
});

test("backing out of a payment untaps the sources and returns the card", () => {
  const driver = toMain(4);
  const hand = driver.me.hand!.length;
  driver.answer({ kind: "act", object: driver.handCard("Champion of Wits").id });
  driver.answer({ kind: "mana", source: driver.me.battlefield.find((object) => object.name === "Island")!.id });
  driver.send({ t: "cancel", id: driver.prompt!.id });
  assert.equal(driver.prompt?.kind, "priority");
  assert.equal(driver.me.hand!.length, hand);
  assert.equal(driver.state.stack.length, 0);
  assert.equal(driver.me.battlefield.some((object) => object.tapped), false);
});

test("tapping a source outside a payment fills the mana pool, and the pool pays", () => {
  const driver = toMain(4);
  const ring = driver.me.battlefield.find((object) => object.name === "Sol Ring")!;
  assert.equal(ring.canAct, true);
  driver.answer({ kind: "act", object: ring.id });
  assert.equal(driver.me.manaPool.C, 2);
  driver.answer({ kind: "act", object: driver.handCard("Abrade").id });
  driver.answer({ kind: "choice", keys: ["destroy"] });
  const target = driver.prompt!.kind === "pick" ? driver.prompt.objects.find((id) => !driver.me.battlefield.some((object) => object.id === id))! : "";
  driver.answer({ kind: "pick", ids: [target] });
  assert.deepEqual(driver.prompt!.kind === "mana" && driver.prompt.pool, ["C"]);
  driver.answer({ kind: "mana", pool: "C" });
  assert.equal(driver.me.manaPool.C, 1);
  driver.payAll();
  assert.equal(driver.state.seats.some((seat) => seat.battlefield.some((object) => object.id === target)), false);
});

test("a wrong answer is an error and the question is asked again", () => {
  const driver = toMain(4);
  driver.answer({ kind: "act", object: driver.handCard("Blaze").id });
  assert.equal(driver.prompt?.kind, "number");
  const first = driver.prompt.id;
  driver.answer({ kind: "number", value: 99 });
  assert.deepEqual(driver.errors, ["bad_answer"]);
  assert.equal(driver.prompt?.kind, "number");
  assert.notEqual(driver.prompt.id, first);
  driver.send({ t: "answer", id: first, answer: { kind: "number", value: 1 } });
  assert.deepEqual(driver.errors, ["bad_answer", "stale_prompt"]);
});

test("a seat at no life loses, and the last seat standing wins", () => {
  const driver = toMain(2);
  // The shrine already dealt 2 of the opponent's 9. Lightning Bolt for 3, then Blaze for the rest.
  assert.equal(driver.state.seats[1].life, 7);
  driver.answer({ kind: "act", object: driver.handCard("Lightning Bolt").id });
  driver.answer({ kind: "pick", ids: ["1"] });
  driver.payAll();
  assert.equal(driver.state.seats[1].life, 4);
  driver.answer({ kind: "act", object: driver.handCard("Blaze").id });
  driver.answer({ kind: "number", value: 4 });
  driver.answer({ kind: "pick", ids: ["1"] });
  driver.payAll();
  assert.equal(driver.state.seats[1].lost, true);
  assert.deepEqual(driver.winners, ["0"]);
  assert.equal(driver.prompt, null);
  assert.equal(driver.game.receive({ t: "concede" }).length, 0);
});

test("conceding with two seats ends the game for the other seat", () => {
  const driver = new Driver(2);
  driver.send({ t: "concede" });
  assert.deepEqual(driver.winners, ["1"]);
  assert.equal(driver.me.lost, true);
});

test("conceding at a bigger table lets the others play on to an end, a turn at a time", () => {
  const driver = new Driver(5);
  driver.answer({ kind: "mulligan", keep: true });
  driver.send({ t: "concede" });
  assert.equal(driver.me.lost, true);
  assert.equal(driver.winners, null);
  assert.equal(driver.prompt, null);
  let turns = 0;
  while (driver.game.wantsAdvance && turns < 2000) {
    driver.take(driver.game.advance());
    turns += 1;
  }
  assert.ok(driver.winners, "the game ended");
  assert.equal(driver.winners.length, 1);
  assert.equal(driver.prompt, null);
});

test("resync repeats hello, the state and the open prompt", () => {
  const driver = toMain(3);
  const open = driver.prompt;
  const messages = driver.game.receive({ t: "resync" });
  assert.deepEqual(messages.map((message) => message.t), ["hello", "state", "prompt"]);
  assert.deepEqual(messages[2], { t: "prompt", prompt: open });
});

test("a fresh game starts on turn one with empty boards and forty life", () => {
  const driver = new Driver(3, "fresh");
  // With three players the first mulligan is free (CR 103.5c): the second one puts a card on the bottom.
  assert.equal(driver.prompt?.kind === "mulligan" && driver.prompt.nextFree, true);
  driver.answer({ kind: "mulligan", keep: false });
  assert.equal(driver.prompt?.kind === "mulligan" && driver.prompt.bottomIfKept, 0);
  driver.answer({ kind: "mulligan", keep: false });
  assert.equal(driver.prompt?.kind === "mulligan" && driver.prompt.handSize, 7);
  assert.equal(driver.prompt?.kind === "mulligan" && driver.prompt.bottomIfKept, 1);
  assert.equal(driver.state.seats[0].pregame?.mulligans, 2);
  assert.equal(driver.state.startingSeat, driver.state.seats[0].id);
  driver.answer({ kind: "mulligan", keep: true });
  assert.equal(driver.prompt?.kind === "pick" && driver.prompt.purpose, "mulliganBottom");
  assert.equal(driver.state.seats[0].pregame?.state, "bottom");
  driver.answer({ kind: "pick", ids: [driver.me.hand![0].id] });
  assert.equal(driver.me.hand!.length, 7);
  assert.equal(driver.state.turn, 1);
  assert.ok(driver.state.seats.every((seat) => seat.life === 40 && seat.command.length === 1));
});

test("the adapter delivers in order, and waits between snapshots", () => {
  const timers: { run: () => void; ms: number }[] = [];
  const adapter = createMockAdapter({ seats: 4, pace: 300, schedule: (run, ms) => timers.push({ run, ms }) });
  const seen: ServerMessage[] = [];
  adapter.onMessage((message) => seen.push(message));
  void adapter.connect();
  assert.equal(seen.length, 0);
  timers.shift()!.run();
  assert.equal(seen[0].t, "hello");
  assert.equal(seen.at(-1)?.t, "prompt");
  const prompt = seen.at(-1);
  assert.ok(prompt?.t === "prompt" && prompt.prompt);
  adapter.send({ t: "answer", id: prompt.prompt.id, answer: { kind: "mulligan", keep: true } });
  // The answer produced several snapshots: the first is out, the rest wait for the timer.
  const states = () => seen.filter((message) => message.t === "state").length;
  const before = states();
  assert.equal(timers.length, 1);
  assert.equal(timers[0].ms, 300);
  timers.shift()!.run();
  assert.ok(states() > before || seen.at(-1)?.t === "prompt");
  adapter.close();
});

// ---- Protocol v1 ----


/** Casts a card from hand by name and pays for it, answering nothing else. */
function cast(driver: Driver, name: string): void {
  driver.answer({ kind: "act", object: driver.handCard(name).id });
  paySmart(driver);
}

/** Pays coloured mana from the matching land and generic from what is least useful later, so two spells fit in a turn. */
function paySmart(driver: Driver): void {
  while (driver.prompt?.kind === "mana") {
    const prompt = driver.prompt;
    const named = (name: string) => prompt.payable.find((id) => driver.me.battlefield.find((object) => object.id === id)?.name === name);
    const source = prompt.pool.length > 0 ? null : ((prompt.cost.includes("{U}") && named("Island")) || (prompt.cost.includes("{R}") && named("Mountain")) || named("Sol Ring") || named("Mountain") || prompt.payable[0]);
    driver.answer(source ? { kind: "mana", source } : { kind: "mana", pool: prompt.pool[0] });
  }
}

test("pregame: mulligans come before turn one, with no turn, phase, step or active seat", () => {
  for (const setup of ["developed", "fresh"] as const) {
    const driver = new Driver(4, setup);
    assert.equal(driver.state.stage, "pregame");
    assert.equal(driver.state.turn, 0);
    assert.equal(driver.state.phase, null);
    assert.equal(driver.state.step, null);
    assert.equal(driver.state.activeSeat, null);
    driver.answer({ kind: "mulligan", keep: true });
    assert.equal(driver.state.stage, "playing");
    assert.ok(driver.state.turn >= 1);
    assert.notEqual(driver.state.activeSeat, null);
    assert.ok(driver.logs.some((line) => line.endsWith("goes first.")));
  }
});

test("pregame: on a fresh table another seat takes a mulligan and keeps six", () => {
  const driver = new Driver(4, "fresh");
  driver.answer({ kind: "mulligan", keep: true });
  assert.ok(driver.logs.includes("Thane takes a mulligan."));
  // Four players: that first mulligan is free, so Thane keeps seven.
  assert.ok(driver.logs.includes("Thane keeps 7 cards."));
});

test("the game ends in stage over", () => {
  const driver = new Driver(2);
  driver.send({ t: "concede" });
  assert.equal(driver.state.stage, "over");
});

test("priority offers long passes, and refuses one that is not on offer", () => {
  const driver = toMain(4);
  assert.deepEqual(driver.prompt?.kind === "priority" && driver.prompt.passUntil, ["nextStep", "endOfTurn", "myTurn", "endStep", "nextMain", "endStepBeforeMyTurn"]);
  driver.answer({ kind: "pass", until: "stackEmpty" });
  assert.deepEqual(driver.errors, ["bad_answer"]);
  assert.equal(driver.prompt?.kind, "priority");
});

test("passing until end of turn skips the rest of the turn, attack included", () => {
  const driver = toMain(4);
  const turn = driver.state.turn;
  driver.answer({ kind: "pass", until: "endOfTurn" });
  assert.ok(!driver.kinds.has("attackers"));
  assert.ok(driver.state.turn > turn, "the next question comes in a later turn");
});

test("passing until my turn is not asked for priority again before it, but a real decision still comes", () => {
  const driver = toMain(4);
  const turn = driver.state.turn;
  driver.answer({ kind: "pass", until: "myTurn" });
  // Either nothing was asked until the turn came round, or a real decision (blockers) cut the pass short.
  assert.ok(driver.state.turn > turn);
  assert.ok(driver.prompt);
  if (driver.state.activeSeat !== "0") assert.notEqual(driver.prompt.kind, "priority");
});

test("a pick over the library brings the cards with it as shown", () => {
  const driver = toMain(4);
  cast(driver, "Champion of Wits");
  driver.answer({ kind: "yesNo", value: true });
  const keep = new Set(["Gamble", "Fact or Fiction"]);
  assert.equal(driver.prompt?.kind, "pick");
  driver.answer({ kind: "pick", ids: driver.me.hand!.filter((card) => !keep.has(card.name) && card.name !== "Mountain").slice(0, 2).map((card) => card.id) });
  cast(driver, "Gamble");
  const prompt = driver.prompt;
  assert.ok(prompt?.kind === "pick");
  assert.equal(prompt.shown.length, driver.me.libraryCount);
  assert.deepEqual([...prompt.objects].sort(), prompt.shown.map((card) => card.id).sort());
  const onTable = new Set(driver.state.seats.flatMap((seat) => [...seat.battlefield, ...seat.graveyard, ...seat.exile, ...seat.command, ...(seat.hand ?? [])]).map((object) => object.id));
  assert.ok(prompt.shown.every((card) => !onTable.has(card.id)), "shown cards are in no visible zone");
  assert.deepEqual(prompt.shown.map((card) => card.name), [...prompt.shown.map((card) => card.name)].sort(), "sorted, so the library order stays hidden");
  const wanted = prompt.shown.find((card) => card.name === "Shivan Dragon")!;
  const hand = driver.me.handCount;
  driver.answer({ kind: "pick", ids: [wanted.id] });
  assert.equal(driver.me.handCount, hand, "one card in, one discarded at random");
  assert.ok(driver.logs.some((line) => line.includes("discards") && line.includes("at random")));
});

test("piles: one pile goes to hand, the other to the graveyard", () => {
  const driver = toMain(4);
  cast(driver, "Champion of Wits");
  driver.answer({ kind: "yesNo", value: true });
  driver.answer({ kind: "pick", ids: [driver.handCard("Gamble").id, driver.handCard("Raging Goblin").id] });
  cast(driver, "Fact or Fiction");
  const prompt = driver.prompt;
  assert.ok(prompt?.kind === "piles");
  assert.equal(prompt.piles.length, 2);
  assert.equal(prompt.piles.flat().length, prompt.shown.length);
  assert.ok(prompt.piles.flat().every((id) => prompt.shown.some((card) => card.id === id)));
  driver.answer({ kind: "piles", pile: 7 });
  assert.deepEqual(driver.errors, ["bad_answer"]);
  assert.equal(driver.prompt?.kind, "piles", "asked again after the refusal");
  const again = driver.prompt as Extract<Prompt, { kind: "piles" }>;
  const hand = driver.me.handCount;
  const graveyard = driver.me.graveyard.length;
  driver.answer({ kind: "piles", pile: 1 });
  assert.equal(driver.me.handCount, hand + again.piles[1].length);
  assert.equal(driver.me.graveyard.length, graveyard + again.piles[0].length + 1, "the other pile and the spell itself");
});

test("every seat carries a sleeve and a playmat field, and the mock shows both set and unset", () => {
  const driver = new Driver(8);
  for (const seat of driver.state.seats) {
    assert.ok("sleeve" in seat && "playmat" in seat);
    assert.ok(seat.sleeve === null || seat.sleeve.startsWith("data:image/svg+xml,"));
  }
  assert.ok(driver.state.seats.some((seat) => seat.sleeve === null && seat.playmat === null));
  assert.ok(new Set(driver.state.seats.map((seat) => seat.playmat)).size >= 5, "varied");
  const mine = new MockGame({ seats: 2, youLook: { sleeve: "/api/play/looks/a/image", playmat: null } });
  mine.start();
  assert.equal(mine.snapshot().seats[0].sleeve, "/api/play/looks/a/image");
  assert.equal(mine.snapshot().seats[0].playmat, null);
});

test("custom art travels as the object's image, in every player's view", () => {
  const driver = new Driver(4);
  const custom = driver.state.seats.flatMap((seat) => seat.battlefield).filter((object) => object.image?.setCode === "custom");
  assert.ok(custom.length >= 2);
});

test("cancel is offered only where backing out costs nothing, and an error names the prompt it refused", () => {
  const driver = toMain(4);
  assert.equal(driver.prompt?.cancellable, false, "priority");
  driver.answer({ kind: "act", object: driver.handCard("Lightning Bolt").id });
  assert.equal(driver.prompt?.kind, "pick");
  assert.equal(driver.prompt?.cancellable, true, "choosing a target for a spell");
  const refused = driver.prompt!.id;
  driver.answer({ kind: "pick", ids: ["nothing"] });
  const error = driver.all.filter((message) => message.t === "error").at(-1);
  assert.equal(error?.t === "error" && error.prompt, refused);
  assert.equal(driver.prompt?.kind, "pick", "asked again");
});

test("mana: done pays the rest automatically", () => {
  const driver = toMain(4);
  driver.answer({ kind: "act", object: driver.handCard("Champion of Wits").id });
  assert.equal(driver.prompt?.kind, "mana");
  driver.answer({ kind: "mana", done: true });
  assert.equal(driver.prompt?.kind, "yesNo", "paid in one answer, the creature entered");
  assert.ok(driver.me.battlefield.some((object) => object.name === "Champion of Wits"));
});

test("commander damage is keyed by owner seat and commander name", () => {
  const driver = new Driver(4);
  assert.deepEqual(Object.keys(driver.me.commanderDamage), ["1:Krenko, Mob Boss"]);
  assert.deepEqual(driver.state.seats.map((seat) => seat.id), ["0", "1", "2", "3"]);
});

// ---- Hidden steps: flow and Hold (docs/play/protocol.md) ----

const flowOf = (driver: Driver) => (driver.prompt?.kind === "priority" ? driver.prompt.flow : undefined);

test("flow: the own main phase before combat offers Attack, after combat End turn", () => {
  const driver = toMain(4);
  assert.equal(driver.state.activeSeat, "0");
  // The developed table has creatures that can attack.
  assert.equal(flowOf(driver), "main");
  driver.answer({ kind: "pass" });
  assert.equal(driver.prompt?.kind, "attackers");
  driver.answer({ kind: "attackers", attacks: [] });
  assert.equal(flowOf(driver), "afterCombat");
});

test("flow: with nothing to attack with the first main phase is afterCombat, End turn only", () => {
  const driver = new Driver(2, "fresh");
  driver.answer({ kind: "mulligan", keep: true });
  for (let n = 0; n < 60 && !(driver.prompt?.kind === "priority" && driver.state.activeSeat === "0" && driver.state.phase === "main1"); n += 1) simple(driver, new Set());
  assert.equal(driver.state.phase, "main1");
  assert.equal(flowOf(driver), "afterCombat");
});

test("flow: every priority prompt of the mock carries a flow the table knows", () => {
  const driver = new Driver(4);
  const seen = new Set<string>();
  for (let n = 0; n < 300 && !driver.winners && driver.prompt; n += 1) {
    if (driver.prompt.kind === "priority") {
      assert.ok(["respond", "main", "afterCombat", "held"].includes(String(driver.prompt.flow)), String(driver.prompt.flow));
      seen.add(String(driver.prompt.flow));
      // Never asked on another player's turn with an empty stack while Hold is off.
      if (driver.state.activeSeat !== "0") assert.ok(driver.state.stack.length > 0);
    }
    simple(driver, new Set());
  }
  assert.ok(seen.has("main") || seen.has("afterCombat"));
});

test("Hold: with it on the seat is asked at another player's end step, and it goes off at its own first main", () => {
  const driver = toMain(4);
  driver.send({ t: "flow", hold: true });
  // The own turn: main, no attack, after combat, then the own end step, asked because Hold is on.
  driver.answer({ kind: "pass" });
  if (driver.prompt?.kind === "attackers") driver.answer({ kind: "attackers", attacks: [] });
  assert.equal(flowOf(driver), "afterCombat");
  driver.answer({ kind: "pass" });
  assert.equal(flowOf(driver), "held");
  assert.equal(driver.state.phase, "ending");
  // Through the other players' turns: every priority question on them is a respond or a held one, and at least one
  // comes in an end step with nothing on the stack.
  let endSteps = 0;
  // The mock answered the switch with the state it now has; the next flow message is the one that turns it off.
  assert.deepEqual(driver.all.filter((message) => message.t === "flow"), [{ t: "flow", hold: true }]);
  const flowAt = () => driver.all.findIndex((message) => message.t === "flow" && !message.hold);
  for (let n = 0; n < 200 && driver.prompt && !driver.winners; n += 1) {
    if (driver.state.activeSeat === "0" && driver.state.phase === "main1" && driver.prompt.kind === "priority") break;
    if (driver.prompt.kind === "priority" && driver.state.activeSeat !== "0" && driver.state.phase === "ending" && driver.state.stack.length === 0) {
      assert.equal(flowOf(driver), "held");
      endSteps += 1;
    }
    simple(driver, new Set());
  }
  assert.ok(endSteps >= 1, "asked at an opponent's end step");
  // The own next first main: Hold went off and the table was told, before the question.
  assert.equal(driver.state.activeSeat, "0");
  const told = driver.all[flowAt()];
  assert.deepEqual(told, { t: "flow", hold: false });
  assert.ok(flowAt() < driver.all.lastIndexOf(driver.all.findLast((message) => message.t === "prompt" && message.prompt !== null)!));
  assert.ok(["main", "afterCombat"].includes(String(flowOf(driver))));
});

test("Hold: turning it off passes a question that was open only because of it", () => {
  const driver = toMain(4);
  driver.send({ t: "flow", hold: true });
  driver.answer({ kind: "pass" });
  if (driver.prompt?.kind === "attackers") driver.answer({ kind: "attackers", attacks: [] });
  driver.answer({ kind: "pass" });
  assert.equal(flowOf(driver), "held");
  const held = driver.prompt!.id;
  driver.send({ t: "flow", hold: false });
  assert.deepEqual(driver.errors, []);
  assert.notEqual(driver.prompt?.id, held);
  assert.notEqual(flowOf(driver), "held");
});

test("Hold off: nothing is asked in an end step", () => {
  const driver = toMain(4);
  for (let n = 0; n < 200 && driver.prompt && !driver.winners; n += 1) {
    if (driver.prompt.kind === "priority") assert.notEqual(driver.state.phase, "ending");
    simple(driver, new Set());
  }
});

test("an older table's autoPass message is accepted and ignored", () => {
  const driver = toMain(4);
  const before = driver.prompt?.id;
  driver.send({ t: "autoPass", noResponse: false } as unknown as ClientMessage);
  assert.deepEqual(driver.errors, []);
  assert.equal(driver.prompt?.id, before);
});

test("liveness: a beat is answered with a beat, a nudge is logged once and then refused, and neither disturbs the open question", () => {
  const driver = new Driver(3);
  const open = driver.prompt?.id;
  assert.ok(open);
  assert.deepEqual(driver.game.receive({ t: "beat" }), [{ t: "beat" }]);
  assert.deepEqual(driver.game.receive({ t: "beat", here: true }), [{ t: "beat" }]);
  const other = driver.state.seats.find((seat) => seat.id !== driver.game.snapshot().seats[0].id)!;
  const you = driver.all.find((message) => message.t === "hello")!;
  const target = driver.state.seats.find((seat) => you.t === "hello" && seat.id !== you.you) ?? other;
  const first = driver.game.receive({ t: "nudge", seat: target.id });
  assert.ok(first.some((message) => message.t === "log" && /nudges/.test(message.text)), "everyone reads the nudge");
  assert.ok(!first.some((message) => message.t === "error"));
  const again = driver.game.receive({ t: "nudge", seat: target.id });
  assert.deepEqual(again.filter((message) => message.t === "error").map((message) => (message.t === "error" ? message.code : "")), ["nudge_refused"]);
  const self = driver.game.receive({ t: "nudge", seat: you.t === "hello" && you.you ? you.you : "" });
  assert.deepEqual(self.filter((message) => message.t === "error").map((message) => (message.t === "error" ? message.code : "")), ["nudge_refused"]);
  // No stale_prompt, and the question asked before is still the one open.
  assert.equal(driver.prompt?.id, open);
  driver.answer({ kind: "pass" });
  assert.ok(!driver.errors.includes("stale_prompt"));
});
