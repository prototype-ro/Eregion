// Dev mode (no backend): what the bridge does when things go wrong around a game.
//  1. a seat's engine connection is cut mid-game (GET /debug/drop): the game must go on;
//  2. a player concedes while the player holding priority has no browser attached: the game must end at once;
//  3. a seat with no browser passes priority by itself after BRIDGE_ABSENT_PASS_SECONDS and concedes after
//     BRIDGE_ABSENT_CONCEDE_SECONDS (start the bridge with small values, e.g. 3 and 15).
// node qa/resilience.mjs [http://127.0.0.1:8799]
const HTTP = process.argv[2] || "http://127.0.0.1:8799";
const WS = HTTP.replace(/^http/, "ws");
const T0 = Date.now();
const say = (who, text) => console.log(`${((Date.now() - T0) / 1000).toFixed(2).padStart(7)}s [${who}] ${text}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failed = 0;
const check = (ok, text) => { say(ok ? "ok" : "FAIL", text); if (!ok) failed++; };

class P {
  constructor(lobby, seat, seats) {
    this.lobby = lobby; this.seat = seat; this.seats = seats; this.silent = false; this.errors = []; this.over = null; this.prompt = null;
    this.open();
  }
  open() {
    this.ws = new WebSocket(`${WS}/ws?dev=${this.lobby}:${this.seat}:P${this.seat}&seats=${this.seats}`);
    this.ws.onmessage = (e) => this.on(JSON.parse(e.data));
  }
  close() { this.ws.close(); }
  send(m) { this.ws.send(JSON.stringify(m)); }
  on(m) {
    if (m.t === "state") this.state = m.state;
    else if (m.t === "error") { this.errors.push(m.code); say("seat" + this.seat, "error " + JSON.stringify(m)); }
    else if (m.t === "over") this.over = m.winners;
    else if (m.t === "prompt") { this.prompt = m.prompt; if (m.prompt && !this.silent && m.prompt.kind !== this.hold) setTimeout(() => this.answer(m.prompt), 20); }
  }
  answer(p) {
    if (this.silent || !this.prompt || this.prompt.id !== p.id) return;
    const a = { mulligan: { kind: "mulligan", keep: true }, priority: { kind: "pass" }, yesNo: { kind: "yesNo", value: false },
      attackers: { kind: "attackers", attacks: [] }, blockers: { kind: "blockers", blocks: [] } }[p.kind]
      || (p.kind === "pick" ? { kind: "pick", ids: [...p.seats, ...p.objects].slice(0, Math.max(1, p.min)) } : null);
    if (a) this.send({ t: "answer", id: p.id, answer: a }); else say("seat" + this.seat, "no answer for " + p.kind);
  }
  turn() { return this.state ? this.state.turn : 0; }
  seatView(id) { return this.state.seats.find((x) => x.id === String(id)); }
}
const until = async (cond, ms) => { const end = Date.now() + ms; while (Date.now() < end) { if (cond()) return true; await sleep(100); } return cond(); };

// ---- 1 and 2
{
  const lobby = "res" + process.pid;
  const a = new P(lobby, 0, 2); await sleep(600); const b = new P(lobby, 1, 2);
  check(await until(() => a.turn() >= 3, 60000), "two seats reached turn 3");
  const r = await fetch(`${HTTP}/debug/drop?room=dev-${lobby}&seat=0`);
  const at = a.turn();
  say("drop", `engine connection of seat 0 cut at turn ${at}: ${r.status} ${await r.text()}`);
  // XMage can stand still for up to 60 s here: when it is in the middle of sending to the connection that was cut,
  // its game thread waits for that send to time out. The game must go on after that at the latest.
  const cutAt = Date.now();
  const wentOn = await until(() => a.turn() >= at + 4, 100000);
  check(wentOn, `after the cut the game went on: turn ${at} -> ${a.turn()} after ${((Date.now() - cutAt) / 1000).toFixed(1)} s, errors seat0 ${JSON.stringify(a.errors)} seat1 ${JSON.stringify(b.errors)}`);
  const rooms = await (await fetch(`${HTTP}/debug/rooms`)).json();
  const room = rooms.find((x) => x.code === "dev-" + lobby);
  say("drop", "engine reconnects per seat: " + JSON.stringify(room.seats.map((s) => s.engineReconnects)));
  if (!wentOn) say("drop", "room: " + JSON.stringify(room));
  // 1b: the connection is cut while seat 0 owes an answer to a pick (the discard at end of turn), and the answer
  // is sent into the cut. XMage does not always ask again; the bridge must.
  a.hold = "pick";
  if (await until(() => a.prompt && a.prompt.kind === "pick", 60000)) {
    const p = a.prompt; const at2 = a.turn();
    await fetch(`${HTTP}/debug/drop?room=dev-${lobby}&seat=0`);
    a.hold = null; a.answer(p);
    say("drop", `engine connection of seat 0 cut at turn ${at2} with a pick open, answer sent into the cut`);
    check(await until(() => a.turn() >= at2 + 3, 60000), `after a cut with an answer in flight the game went on: turn ${at2} -> ${a.turn()}, errors seat0 ${JSON.stringify(a.errors)}`);
  } else { a.hold = null; check(false, "seat 0 never got a pick prompt to test with"); }
  // seat 1 stops answering; once it holds priority it closes its browser
  b.silent = true;
  check(await until(() => b.prompt && b.prompt.kind === "priority", 30000), "seat 1 holds an unanswered prompt: " + (b.prompt && b.prompt.kind));
  b.close();
  await sleep(1500);
  const t = Date.now();
  a.send({ t: "concede" });
  const ended = await until(() => a.over, 10000);
  check(ended && JSON.stringify(a.over) === '["1"]', `seat 0 conceded while absent seat 1 held priority: over ${JSON.stringify(a.over)} after ${Date.now() - t} ms`);
  a.close();
}
// ---- 3
{
  const lobby = "abs" + process.pid;
  const ps = [new P(lobby, 0, 3)]; await sleep(600); ps.push(new P(lobby, 1, 3), new P(lobby, 2, 3));
  check(await until(() => ps[0].turn() >= 2, 60000), "three seats reached turn 2");
  ps[2].close();
  const t = Date.now(); const at = ps[0].turn();
  say("absent", `seat 2 closed its browser at turn ${at}`);
  check(await until(() => ps[0].turn() >= at + 4, 120000), `with seat 2 away the game went on: turn ${at} -> ${ps[0].turn()} in ${((Date.now() - t) / 1000).toFixed(1)} s`);
  const gone = await until(() => ps[0].seatView(2).lost, 120000);
  check(gone, `seat 2 conceded by the bridge after ${((Date.now() - t) / 1000).toFixed(1)} s away (lost=${ps[0].seatView(2).lost}); game over: ${JSON.stringify(ps[0].over)}`);
  const at2 = ps[0].turn();
  check(await until(() => ps[0].turn() >= at2 + 2, 60000), `the other two play on: turn ${at2} -> ${ps[0].turn()}`);
  ps[1].send({ t: "concede" });
  check(await until(() => ps[0].over, 10000), "then seat 1 concedes: over " + JSON.stringify(ps[0].over));
}
say("result", failed ? `FAILED ${failed}` : "PASS");
process.exit(failed ? 1 : 0);
