import assert from "node:assert/strict";
import { test } from "node:test";
import type { EngineAdapter, ServerMessage, TableState } from "./protocol.ts";
import { withMockSocial } from "./social/mockSocial.ts";
import { canSay, chatLine, CHAT_BURST, CHAT_BURST_MS, cleanText, initialSocial, pingOf, PING_MS, rematchHref, socialReducer, type SocialState } from "./social/store.ts";
import { curvePath, emptyTrack, summarize, track } from "./social/summary.ts";

const seats = ["0", "1"];
const receive = (state: SocialState, message: unknown, extra: { open?: boolean; muted?: string[]; now?: number } = {}) =>
  socialReducer(state, { type: "message", message, now: extra.now ?? 1000, open: extra.open ?? false, seats, muted: extra.muted ?? [] });

test("text is one plain line: controls, zero-width and direction marks go, spaces fold", () => {
  assert.equal(cleanText("  a \n\t b  "), "a b");
  assert.equal(cleanText("a​b‮c"), "abc");
  assert.equal(cleanText("<img src=x onerror=alert(1)>"), "<img src=x onerror=alert(1)>");
});

test("a chat frame is checked before it becomes a line", () => {
  assert.equal(chatLine({ t: "chat", id: 1, from: "0", name: "Ana", text: "hi", at: 5 })?.text, "hi");
  assert.equal(chatLine({ t: "chat", id: "x", from: "0", name: "Ana", text: "hi" }), null);
  assert.equal(chatLine({ t: "chat", id: 2, from: 3, name: "Ana", text: "hi" }), null);
  assert.equal(chatLine({ t: "chat", id: 3, from: null, name: "Ana", text: "   " }), null);
  const spectator = chatLine({ t: "chat", id: 4, from: null, name: "Wally", text: "go", spectator: true });
  assert.equal(spectator?.spectator, true);
  assert.equal(spectator?.from, null);
  assert.equal([...(chatLine({ t: "chat", id: 5, from: "1", name: "B", text: "x".repeat(900) })?.text ?? "")].length, 280);
});

test("lines count as unread while the talk is closed, never twice, and never from a muted player", () => {
  let s = receive(initialSocial, { t: "chat", id: 1, from: "0", name: "Ana", text: "one" });
  s = receive(s, { t: "chat", id: 1, from: "0", name: "Ana", text: "one" });
  assert.equal(s.chat.length, 1);
  assert.equal(s.unread, 1);
  s = receive(s, { t: "chat", id: 2, from: "1", name: "Bo", text: "two" }, { muted: ["1"] });
  assert.equal(s.unread, 1);
  s = receive(s, { t: "chat", id: 3, from: "1", name: "Bo", text: "three" }, { open: true });
  assert.equal(s.unread, 1);
  s = socialReducer(s, { type: "read" });
  assert.equal(s.unread, 0);
});

test("the table keeps the bridge's chat limits", () => {
  const sent: number[] = [];
  let now = 0;
  for (let i = 0; i < CHAT_BURST; i++) {
    assert.equal(canSay(sent, now).ok, true);
    sent.push(now);
    now += 400;
  }
  const refused = canSay(sent, now);
  assert.equal(refused.ok, false);
  assert.ok(!refused.ok && refused.waitMs > 0);
  assert.equal(canSay(sent, CHAT_BURST_MS + 1).ok, true);
  assert.equal(canSay([0], 100).ok, false);
});

test("pointers: one per seat, from seated players only, muted ones hidden, gone after a while", () => {
  assert.deepEqual(pingOf({ t: "presence", seat: "1", act: { kind: "point", object: "obj-9" }, at: 1 }, seats), { seat: "1", target: "obj-9" });
  assert.equal(pingOf({ t: "presence", seat: "7", act: { kind: "point", object: "o" } }, seats), null);
  assert.equal(pingOf({ t: "presence", seat: "1", act: { kind: "emote", id: "hello" } }, seats), null);
  let s = receive(initialSocial, { t: "presence", seat: "1", act: { kind: "point", object: "a" } }, { now: 0 });
  s = receive(s, { t: "presence", seat: "1", act: { kind: "point", object: "b" } }, { now: 100 });
  assert.deepEqual(s.pings.map((p) => p.target), ["b"]);
  s = receive(s, { t: "presence", seat: "0", act: { kind: "point", object: "1" } }, { now: 200, muted: ["0"] });
  assert.equal(s.pings.length, 1);
  s = socialReducer(s, { type: "expire", now: 100 + PING_MS });
  assert.equal(s.pings.length, 0);
});

test("spectators and the rematch are read with care", () => {
  let s = receive(initialSocial, { t: "spectators", names: ["Wally", 5, " Zed​ "] });
  assert.deepEqual(s.spectators, ["Wally", "Zed"]);
  s = receive(s, { t: "rematch", status: "open", votes: ["0"], needed: ["0", "1"] });
  assert.equal(s.rematch?.status, "open");
  s = receive(s, { t: "rematch", status: "weird", votes: [] });
  assert.equal(s.rematch?.status, "open");
  s = receive(s, { t: "rematch", status: "ready", votes: ["0", "1"], needed: ["0", "1"], room: "AbCd2345" });
  assert.equal(s.rematch?.room, "AbCd2345");
});

test("talk and the rematch are offered only by an adapter that speaks the social channel", () => {
  let s = receive(initialSocial, { t: "hello", protocol: 1, you: "0" });
  assert.equal(s.live, false);
  s = receive(s, { t: "spectators", names: [] });
  assert.equal(s.live, true);
  s = receive(s, { t: "hello", protocol: 1, you: "0" });
  assert.equal(s.live, false, "a new connection may be an older bridge");
});

test("a rematch leads to the same kind of table", () => {
  assert.equal(rematchHref("NEW12345", { pathname: "/play/t/OLD12345", search: "?engine=xmage&lobby=OLD12345" }), "/play/t/NEW12345?engine=xmage&lobby=NEW12345");
  assert.equal(rematchHref("NEW12345", { pathname: "/play/w/OLD12345", search: "" }), "/play/w/NEW12345");
  assert.equal(rematchHref("p-1", { pathname: "/play/t/x", search: "?mock=1&seats=3&seed=4" }), "/play/t/p-1?mock=1&seats=3");
});

const seat = (id: string, life: number, extra: Partial<TableState["seats"][number]> = {}) =>
  ({ id, name: `P${id}`, userId: null, connected: true, lost: false, life, counters: {}, commanderDamage: {}, manaPool: { W: 0, U: 0, B: 0, R: 0, G: 0, C: 0 }, handCount: 0, libraryCount: 0, hand: null, battlefield: [], graveyard: [], exile: [], command: [], sleeve: null, playmat: null, ...extra }) as TableState["seats"][number];
const table = (turn: number, seatsNow: TableState["seats"]): TableState => ({ stage: "playing", turn, phase: "main1", step: null, activeSeat: "0", prioritySeat: "0", seats: seatsNow, stack: [], combat: [] });

test("the summary follows life turn by turn and orders winners first", () => {
  let h = emptyTrack;
  h = track(h, table(1, [seat("0", 40), seat("1", 40)]), 0);
  const same = track(h, table(1, [seat("0", 40), seat("1", 40)]), 10);
  assert.equal(same, h);
  h = track(h, table(1, [seat("0", 40), seat("1", 35)]), 20);
  h = track(h, table(2, [seat("0", 30), seat("1", 35)]), 30);
  h = track(h, table(3, [seat("0", 0, { lost: true, commanderDamage: { "1:Kaalia": 21 } }), seat("1", 35)]), 3 * 60_000);
  assert.deepEqual(h.life["0"], [40, 30, 0]);
  assert.deepEqual(h.life["1"], [35, 35, 35]);
  assert.equal(h.outOn["0"], 3);
  const end = table(3, [seat("0", 0, { lost: true, commanderDamage: { "1:Kaalia": 21 } }), seat("1", 35)]);
  const sum = summarize(end, ["1"], h, "0", 3 * 60_000);
  assert.deepEqual(sum.seats.map((s) => s.id), ["1", "0"]);
  assert.equal(sum.seats[1].commanderDamage, 21);
  assert.equal(sum.seats[1].lowest, 0);
  assert.equal(sum.seats[1].you, true);
  assert.equal(sum.minutes, 3);
  assert.equal(sum.top, 40);
  assert.equal(curvePath([40, 20, 0], 40, 100, 10), "M0.0,0.0 L50.0,5.0 L100.0,10.0");
  assert.equal(curvePath([10], 20, 50, 10), "M0.0,5.0 L50.0,5.0");
});

function fakeInner(): EngineAdapter & { push(m: unknown): void; sent: unknown[] } {
  const listeners = new Set<(m: ServerMessage) => void>();
  const sent: unknown[] = [];
  return {
    sent,
    push: (m: unknown) => listeners.forEach((l) => l(m as ServerMessage)),
    connect: async () => {},
    onMessage: (l) => (listeners.add(l), () => listeners.delete(l)),
    send: (m) => void sent.push(m),
    close: () => {},
  };
}

test("the practice table answers the social channel as the bridge does", () => {
  const inner = fakeInner();
  const later: (() => void)[] = [];
  let now = 0;
  const adapter = withMockSocial(inner, { schedule: (run) => later.push(run), now: () => now, room: () => "practice-x" });
  const got: { t: string; [k: string]: unknown }[] = [];
  adapter.onMessage((m) => got.push(m as unknown as { t: string }));
  inner.push({ t: "hello", protocol: 1, you: "0" });
  inner.push({ t: "state", seq: 1, state: table(1, [seat("0", 40), seat("1", 40)]) });
  adapter.send({ t: "chat", text: " hello  there " } as never);
  now = 50;
  adapter.send({ t: "chat", text: "again" } as never);
  adapter.send({ t: "presence", act: { kind: "point", object: "1" } } as never);
  adapter.send({ t: "answer", id: "p1", answer: { kind: "pass" } });
  assert.deepEqual(inner.sent, [{ t: "answer", id: "p1", answer: { kind: "pass" } }]);
  const chat = got.filter((m) => m.t === "chat");
  assert.equal(chat.length, 1);
  assert.equal(chat[0].text, "hello there");
  assert.equal(chat[0].name, "P0");
  assert.equal(got.find((m) => m.t === "chatRefused")?.reason, "slow");
  assert.equal(got.find((m) => m.t === "presence")?.seat, "0");
  // no rematch before the game is over
  adapter.send({ t: "rematch", on: true } as never);
  assert.equal(got.filter((m) => m.t === "rematch").length, 0);
  inner.push({ t: "over", winners: ["1"] });
  adapter.send({ t: "rematch", on: true } as never);
  later.shift()!();
  later.shift()!();
  const rematch = got.filter((m) => m.t === "rematch");
  assert.deepEqual(rematch.map((m) => m.status), ["open", "starting", "ready"]);
  assert.equal(rematch[2].room, "practice-x");
});
