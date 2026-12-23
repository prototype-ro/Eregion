import assert from "node:assert/strict";
import { test } from "node:test";
import { canPay, formatCost, maxX, parseCost, payOne } from "./cost.ts";
import { indexState, matchMoves, originOf, seatChanges } from "./diff.ts";
import { newRoomId, tableUrl } from "./engines.ts";
import { handHeight, planHand } from "./layout.ts";
import { MockGame } from "./mockGame.ts";
import type { Prompt, ServerMessage, TableState } from "./protocol.ts";
import { ATTACK_STEP, attackRow, CARD_RATIO, FIELD_W, laneOf, MAT_D, MAT_W, matToTable, planMat, seatSpots, tableRadius, tableToMat, type MatInput } from "./tableWorld.ts";
import { actionView, boardNews, cycleView, homeIndex, sameView, type TableView } from "./views.ts";

const SCREENS = [
  { name: "phone", width: 390, height: 844, top: 44, bottom: 170 },
  { name: "desktop", width: 1440, height: 900, top: 52, bottom: 180 },
];

function stateOf(seats: number): TableState {
  const first = new MockGame({ seats }).start().find((message: ServerMessage) => message.t === "state");
  assert.ok(first && first.t === "state");
  return first.state;
}

const matInput = (state: TableState, index: number, extra: Partial<MatInput> = {}): MatInput => {
  const seat = state.seats[index];
  return { battlefield: seat.battlefield, command: seat.command, graveyardCount: seat.graveyard.length, exileCount: seat.exile.length, libraryCount: seat.libraryCount, handBacks: seat.hand ? 0 : seat.handCount, stepping: new Set(), away: new Set(), ...extra };
};

// ---- The table as a place ----

test("every seat count gets a mat for every seat, on the table and not on top of another", () => {
  for (let count = 2; count <= 8; count += 1) {
    for (const you of [0, count - 1, -1]) {
      const spots = seatSpots(count, you);
      assert.equal(spots.length, count);
      const reach = tableRadius(count);
      for (const spot of spots) {
        for (const [u, v] of [[-MAT_W / 2, -MAT_D / 2], [MAT_W / 2, -MAT_D / 2], [-MAT_W / 2, MAT_D / 2], [MAT_W / 2, MAT_D / 2]]) {
          const at = matToTable(spot, u, v);
          assert.ok(Math.hypot(at.x, at.z) <= reach, `${count} seats: a mat corner is off the table`);
          // A corner of one mat never lies inside another.
          const on = tableToMat(spots.filter((other) => other.index !== spot.index), at.x, at.z);
          assert.equal(on, null, `${count} seats: mats ${spot.index} and ${on?.index} overlap`);
        }
      }
    }
  }
});

test("the local seat is nearest the viewer, whichever seat it is, and the others follow in turn order to its left", () => {
  for (let count = 2; count <= 8; count += 1) {
    for (let you = 0; you < count; you += 1) {
      const spots = seatSpots(count, you);
      const mine = spots.find((spot) => spot.index === you)!;
      assert.ok(Math.abs(mine.x) < 1e-9 && mine.z > 0);
      for (const spot of spots) assert.ok(spot.z <= mine.z + 1e-9);
      // The next to act sits to the left of the local seat (or across, with two).
      const next = spots.find((spot) => spot.index === (you + 1) % count)!;
      assert.ok(count === 2 ? next.z < 0 : next.x < -1e-9, `${count} seats`);
    }
  }
});

test("a mat's own frame points at the table centre from every seat", () => {
  for (const spot of seatSpots(5, 2)) {
    const front = matToTable(spot, 0, MAT_D / 2);
    const back = matToTable(spot, 0, -MAT_D / 2);
    assert.ok(Math.hypot(front.x, front.z) < Math.hypot(back.x, back.z));
    const inside = matToTable(spot, 1.5, 2);
    const found = tableToMat([spot], inside.x, inside.z);
    assert.ok(found && Math.abs(found.u - 1.5) < 1e-9 && Math.abs(found.v - 2) < 1e-9);
  }
  // Seen from behind the local seat, the mat's right is the viewer's right.
  const mine = seatSpots(4, 0)[0];
  assert.ok(matToTable(mine, 3, 0).x > matToTable(mine, -3, 0).x);
});

test("every seat has the same anatomy: creatures in front, lands behind on the left, the rest behind on the right, piles on the right, command zone on the left", () => {
  const state = stateOf(4);
  for (let index = 0; index < 4; index += 1) {
    const seat = state.seats[index];
    const plan = planMat(matInput(state, index));
    const zone = (key: string) => plan.zones.find((candidate) => candidate.key === key)!;
    assert.ok(zone("creatures").v > zone("lands").v);
    assert.ok(zone("lands").u < zone("others").u);
    assert.ok(plan.piles.command.u < zone("lands").u - zone("lands").w / 2);
    assert.ok(plan.piles.library.u > zone("others").u + zone("others").w / 2);
    // From the owner outward: library, graveyard, exile.
    assert.ok(plan.piles.library.v < plan.piles.graveyard.v && plan.piles.graveyard.v < plan.piles.exile.v);
    const byId = new Map(plan.cards.map((card) => [card.id, card]));
    for (const object of seat.battlefield) {
      const card = byId.get(object.id);
      assert.ok(card, `${object.name} has a place`);
      if (object.attachedTo) continue;
      const lane = zone(laneOf(object));
      assert.ok(Math.abs(card.v - lane.v) < 0.01, `${object.name} lies in its row`);
      // Everything stays on the mat, between the command zone and the piles.
      const half = ((card.tapped ? CARD_RATIO : 1) * card.s) / 2;
      assert.ok(card.u - half >= -FIELD_W / 2 - 0.4 && card.u + half <= FIELD_W / 2 + 0.4, `${object.name} is inside the field`);
    }
  }
});

test("identical cards stack with a count, and twenty-five permanents still fit the mat", () => {
  const state = stateOf(4);
  const mine = state.seats[0];
  const plan = planMat(matInput(state, 0));
  const islands = mine.battlefield.filter((object) => object.name === "Island");
  const tops = plan.cards.filter((card) => islands.some((island) => island.id === card.id) && card.top);
  assert.equal(tops.length, 1);
  assert.equal(tops[0].count, islands.length);

  const crowd = new MockGame({ seats: 2, crowd: 25 }).start().find((message: ServerMessage) => message.t === "state");
  assert.ok(crowd && crowd.t === "state");
  const busy = crowd.state.seats[1];
  assert.ok(busy.battlefield.length >= 25);
  const full = planMat(matInput(crowd.state, 1));
  assert.equal(full.cards.length, busy.battlefield.length);
  for (const card of full.cards) assert.ok(Math.abs(card.u) <= MAT_W / 2 && Math.abs(card.v) <= MAT_D / 2 + 0.2 && card.s >= 0.6);
});

test("an attacker being declared steps toward the middle, and one that attacks has left the mat", () => {
  const state = stateOf(3);
  const creature = state.seats[1].battlefield.find((object) => object.typeLine.includes("Creature"))!;
  const plain = planMat(matInput(state, 1)).cards.find((card) => card.id === creature.id)!;
  const stepping = planMat(matInput(state, 1, { stepping: new Set([creature.id]) })).cards.find((card) => card.id === creature.id)!;
  assert.ok(Math.abs(stepping.v - plain.v - ATTACK_STEP) < 1e-9);
  assert.equal(planMat(matInput(state, 1, { away: new Set([creature.id]) })).cards.some((card) => card.id === creature.id), false);
  const row = attackRow(3);
  assert.equal(row.length, 3);
  for (const place of row) assert.ok(place.v - (place.s * CARD_RATIO) / 2 > MAT_D / 2, "attackers stand beyond the defender's front edge");
  assert.ok(row[0].u < row[1].u && row[1].u < row[2].u);
});

test("another player's hand stands as backs along their edge, at most a dozen", () => {
  const state = stateOf(4);
  assert.equal(planMat(matInput(state, 0)).hand.length, 0);
  const theirs = planMat(matInput(state, 1));
  assert.equal(theirs.hand.length, Math.min(12, state.seats[1].handCount));
  for (const back of theirs.hand) assert.ok(back.v < -MAT_D / 2);
  assert.equal(planMat(matInput(state, 1, { handBacks: 40 })).hand.length, 12);
});

// ---- Views ----

test("follow the action: a question goes to the board it is about, several boards go to the overview", () => {
  const state = stateOf(4);
  const base = { id: "p", text: "", source: null, cancellable: false };
  const mine: TableView = { kind: "seat", index: 0 };
  assert.deepEqual(actionView(state, { ...base, kind: "blockers", attackers: [], canBlock: [] } as unknown as Prompt, "0"), mine);
  assert.deepEqual(actionView(state, { ...base, kind: "mana", cost: "", pool: [], payable: [] } as unknown as Prompt, "0"), mine);
  const theirs = state.seats[2].battlefield[0].id;
  const pick = (objects: string[]) => ({ ...base, kind: "pick", objects, seats: [], shown: [], min: 1, max: 1 }) as unknown as Prompt;
  assert.deepEqual(actionView(state, pick([theirs]), "0"), { kind: "seat", index: 2 });
  assert.deepEqual(actionView(state, pick([theirs, state.seats[1].battlefield[0].id]), "0"), { kind: "overview" });
  // Cards of the own hand are drawn only at the own table: a choice among them goes there. Cards brought by the
  // prompt are on screen everywhere: the view stays.
  assert.deepEqual(actionView(state, pick([state.seats[0].hand![0].id]), "0"), mine);
  assert.equal(actionView(state, pick(["not-on-the-table"]), "0"), null);
  // With nothing asked, a combat is watched at the defender's table.
  const attacker = state.seats[1].battlefield.find((object) => object.typeLine.includes("Creature"))!;
  const fight = { ...state, combat: [{ attacker: attacker.id, defending: "3", blockers: [] }] } as TableState;
  assert.deepEqual(actionView(fight, null, "0"), { kind: "seat", index: 3 });
  assert.equal(actionView(state, null, "0"), null);
});

test("cycling walks round the table and back, and a spectator stands behind the first seat", () => {
  const state = stateOf(3);
  let view: TableView = { kind: "seat", index: 0 };
  const seen: number[] = [];
  for (let step = 0; step < 3; step += 1) {
    view = cycleView(state, view, "0", 1);
    assert.equal(view.kind, "seat");
    if (view.kind === "seat") seen.push(view.index);
  }
  assert.deepEqual(seen, [1, 2, 0]);
  assert.deepEqual(cycleView(state, { kind: "seat", index: 0 }, "0", -1), { kind: "seat", index: 2 });
  assert.deepEqual(cycleView(state, { kind: "overview" }, "1", 1), { kind: "seat", index: 1 });
  assert.equal(homeIndex(state, null), 0);
  assert.equal(homeIndex(state, "2"), 2);
  assert.ok(sameView({ kind: "overview" }, { kind: "overview" }) && !sameView({ kind: "seat", index: 1 }, { kind: "seat", index: 2 }));
});

test("a board that changed is news, one that did not is not", () => {
  const before = stateOf(3);
  const after = structuredClone(before);
  after.seats[1].battlefield[0].tapped = !after.seats[1].battlefield[0].tapped;
  after.seats[2].life -= 3;
  assert.deepEqual(boardNews(before, after), ["1", "2"]);
  assert.deepEqual(boardNews(before, before), []);
  assert.deepEqual(boardNews(null, after), []);
});

test("the hand fans along the bottom and fits the width, also with many cards", () => {
  for (const screen of SCREENS) {
    for (const count of [1, 7, 14]) {
      const ids = Array.from({ length: count }, (_, index) => `c${index}`);
      const slots = planHand(ids, screen.width, screen.height);
      assert.equal(slots.length, count);
      for (const slot of slots) assert.ok(slot.x - slot.w / 2 >= 0 && slot.x + slot.w / 2 <= screen.width, `${screen.name} ${count}`);
      for (let index = 1; index < slots.length; index += 1) assert.ok(slots[index].x > slots[index - 1].x);
      assert.ok(slots[0].y > screen.height - handHeight(screen.width, screen.height) - 10);
    }
  }
  const raised = planHand(["a", "b", "c"], 390, 844, "b");
  assert.ok(raised[1].y < planHand(["a", "b", "c"], 390, 844)[1].y);
});

// ---- diff ----

test("a card that changes id as it changes zone is matched to where it was", () => {
  const game = new MockGame({ seats: 3 });
  const states: TableState[] = [];
  const take = (messages: ServerMessage[]) => {
    let prompt = null;
    for (const message of messages) {
      if (message.t === "state") states.push(message.state);
      if (message.t === "prompt") prompt = message.prompt;
    }
    return prompt;
  };
  let prompt = take(game.start());
  prompt = take(game.receive({ t: "answer", id: prompt!.id, answer: { kind: "mulligan", keep: true } }));
  prompt = take(game.receive({ t: "answer", id: prompt!.id, answer: { kind: "pick", ids: ["1"] } }));
  prompt = take(game.receive({ t: "answer", id: prompt!.id, answer: { kind: "order", ids: prompt!.kind === "order" ? prompt.objects : [] } }));
  const before = states.at(-1)!;
  const land = before.seats[0].hand!.find((card) => card.name === "Mountain")!;
  take(game.receive({ t: "answer", id: prompt!.id, answer: { kind: "act", object: land.id } }));
  const after = states.at(-1)!;
  const moves = matchMoves(indexState(before), indexState(after));
  assert.equal(moves.size, 1);
  const [[to, from]] = [...moves];
  assert.equal(from, land.id);
  assert.equal(indexState(after).get(to)?.zone, "battlefield");
});

test("a hidden card has no identity, and an appearing card is traced to a hand or a library", () => {
  const state = stateOf(3);
  const hidden = state.seats[1].battlefield.find((object) => object.faceDown)!;
  const without: TableState = { ...state, seats: state.seats.map((seat, index) => (index === 1 ? { ...seat, battlefield: seat.battlefield.filter((object) => object !== hidden) } : seat)) };
  const again: TableState = { ...state, seats: state.seats.map((seat, index) => (index === 1 ? { ...seat, battlefield: [...seat.battlefield.filter((object) => object !== hidden), { ...hidden, id: "new" }] } : seat)) };
  // On the battlefield a hidden face-down card that comes back under a new id, with the same player, is the same card
  // turned over ("Face-down ids" in docs/play/protocol.md); with another player, or in another zone, it is not.
  assert.deepEqual([...matchMoves(indexState(state), indexState(again))], [["new", hidden.id]]);
  const elsewhere: TableState = { ...without, seats: without.seats.map((seat, index) => (index === 2 ? { ...seat, battlefield: [...seat.battlefield, { ...hidden, id: "new" }] } : seat)) };
  assert.equal(matchMoves(indexState(state), indexState(elsewhere)).size, 0);
  const buried: TableState = { ...without, seats: without.seats.map((seat, index) => (index === 1 ? { ...seat, graveyard: [...seat.graveyard, { ...hidden, id: "new" }] } : seat)) };
  assert.equal(matchMoves(indexState(state), indexState(buried)).size, 0);

  const cast: TableState = { ...without, seats: without.seats.map((seat, index) => (index === 1 ? { ...seat, handCount: seat.handCount - 1 } : seat)), stack: [{ ...state.seats[0].battlefield[0], id: "spell", owner: "1", controller: "1", kind: "spell" }] };
  assert.deepEqual(originOf(indexState(cast).get("spell")!, without, cast), { seat: "1", from: "hand" });
});

test("life changes and losses are reported per seat", () => {
  const state = stateOf(3);
  const after: TableState = { ...state, seats: state.seats.map((seat, index) => (index === 2 ? { ...seat, life: seat.life - 5, lost: true } : seat)) };
  assert.deepEqual(seatChanges(state, after), [{ seat: "2", life: -5, lost: true }]);
  assert.deepEqual(seatChanges(null, after), []);
  assert.deepEqual(seatChanges(state, state), []);
});

// ---- cost ----

test("costs parse, pay coloured symbols with their colour first, and print back", () => {
  const cost = parseCost("{2}{W}{B}");
  assert.deepEqual(cost, { generic: 2, colored: ["W", "B"], x: 0 });
  assert.equal(formatCost(cost), "{2}{W}{B}");
  assert.deepEqual(payOne(cost, "W"), { cost: { generic: 2, colored: ["B"], x: 0 }, used: true });
  assert.deepEqual(payOne(cost, "R").cost, { generic: 1, colored: ["W", "B"], x: 0 });
  assert.equal(payOne(parseCost("{U}"), "R").used, false);
  assert.equal(formatCost(parseCost("")), "");
  assert.equal(parseCost("{X}{R}").x, 1);
});

test("what can be paid depends on colours, and X takes what is left", () => {
  assert.equal(canPay(parseCost("{1}{U}{R}"), ["U", "R", "C"]), true);
  assert.equal(canPay(parseCost("{1}{U}{R}"), ["R", "R", "C"]), false);
  assert.equal(canPay(parseCost("{U}{U}"), ["U"]), false);
  assert.equal(maxX(parseCost("{X}{R}"), ["R", "U", "U", "C"]), 3);
  assert.equal(maxX(parseCost("{X}{R}"), ["U", "U"]), -1);
});

// ---- engines ----

test("a table address carries the mock switch or the engine, and the lobby it came from", () => {
  assert.equal(tableUrl({ engine: "mock", room: "abc" }, { code: "QWERTY12", seats: 5 }), "/play/t/abc?mock=1&seats=5&lobby=QWERTY12");
  assert.equal(tableUrl({ engine: "xmage", room: "r 1" }, { seats: 3 }), "/play/t/r%201?engine=xmage");
  assert.equal(tableUrl({ engine: "xmage", room: "r" }, { seats: 12, mockLobby: true }), "/play/t/r?mock=1&seats=8");
  assert.match(newRoomId(), /^[a-z2-9]{12}$/);
});

test("a prompt that comes back after a refusal keeps what still fits", async () => {
  const { keepSelection, startSelection } = await import("./selection.ts");
  const old = { ...startSelection(null), picks: ["a", "gone", "s1"], attacks: { c1: "s1", c2: "s9" } };
  const pick = { id: "p2", text: "", source: null, kind: "pick", min: 1, max: 2, objects: ["a", "b"], seats: ["s1"], optional: false, shown: [] } as const;
  assert.deepEqual(keepSelection(pick, old).picks, ["a", "s1"]);
  assert.equal(keepSelection(pick, old).promptId, "p2");
  const attackers = { id: "p3", text: "", source: null, kind: "attackers", canAttack: ["c1", "c2"], defenders: ["s1", "s2"] } as const;
  assert.deepEqual(keepSelection(attackers, old).attacks, { c1: "s1" });
});

test("the bridge is reached with a ticket, and a refused ticket is explained in words", async () => {
  const { bridgeUrl, ticketProblem, adapterFor, readTableAddress } = await import("./connect.ts");
  assert.equal(bridgeUrl("a b", "wss://bridge.example/"), "wss://bridge.example/ws?ticket=a%20b");
  assert.equal(bridgeUrl("t", undefined), null);
  for (const status of [0, 401, 403, 404, 409, 503, 500]) assert.ok(ticketProblem(status).length > 10);
  assert.notEqual(ticketProblem(503), ticketProblem(409));
  // Without a way to ask for tickets there is no adapter, only a reason.
  assert.equal(typeof adapterFor(readTableAddress("ABC", new URLSearchParams("engine=xmage"))), "string");
});

test("the socket goes to the address the API sent with the ticket, else the build's, and never to an offline bridge", async () => {
  const { socketFor, NO_GAME_SERVER, adapterFor, readTableAddress } = await import("./connect.ts");
  const built = "wss://built.example";
  assert.equal(socketFor({ ticket: "t", bridgeUrl: "wss://new-name.trycloudflare.com", bridgeState: "online" }, built), "wss://new-name.trycloudflare.com/ws?ticket=t");
  assert.equal(socketFor({ ticket: "t", bridgeUrl: "wss://new-name.trycloudflare.com", bridgeState: "online" }, undefined), "wss://new-name.trycloudflare.com/ws?ticket=t");
  // An older backend, or a bridge that never announced: the build's address.
  assert.equal(socketFor({ ticket: "t" }, built), "wss://built.example/ws?ticket=t");
  assert.equal(socketFor({ ticket: "t", bridgeUrl: null, bridgeState: "unannounced" }, built), "wss://built.example/ws?ticket=t");
  assert.equal(socketFor({ ticket: "t", bridgeUrl: null, bridgeState: "unannounced" }, undefined), null);
  // It announced once and went quiet: not tried, even with a built-in address.
  assert.equal(socketFor({ ticket: "t", bridgeUrl: null, bridgeState: "offline" }, built), null);

  // The table says there is no game server when the ticket answer leads nowhere.
  const offline = adapterFor(readTableAddress("ABC", new URLSearchParams("engine=xmage")), { ticket: async () => ({ ticket: "t", bridgeUrl: null, bridgeState: "offline" }) });
  assert.notEqual(typeof offline, "string");
  if (typeof offline !== "string") {
    await assert.rejects(offline.connect(), (error: Error) => error.message === NO_GAME_SERVER);
    offline.close();
  }
});
