// QA: reconnect with a fresh ticket mid-game, a reused ticket, an expired ticket, a ticket for a user who left the
// lobby, tickets of strangers, and tickets after the end. Real backend, real bridge, real decks; nobody attacks so the
// game lasts.
// node qa/tickets.mjs <cards.json> <deckA.tsv> <deckB.tsv>
import { brief, CHECK, call, createDeck, lobbyFor, loadCards, Player, probe, register, say, sleep, ticket, tsvDeck } from "./lib.mjs";

const [cardsPath, tsvA, tsvB] = process.argv.slice(2);
const cards = loadCards(cardsPath);
const A = await register("Elrond");
const B = await register("Galadriel");
const C = await register("Gollum");
const deckA = await createDeck(A, cards, "A", tsvDeck(tsvA));
const deckB = await createDeck(B, cards, "B", tsvDeck(tsvB));
const { code } = await lobbyFor([A, B], [deckA, deckB]);
say("setup", "lobby " + code);

let t = await ticket(C, code);
say("stranger", `POST ticket as a user not in the lobby: ${t.status} ${t.error || ""}`);
t = await ticket(A, "Zzzz2345");
say("stranger", `POST ticket for an unknown code: ${t.status} ${t.error || ""}`);

const pa = new Player(A, code, { delay: 20, noAttack: true });
const pb = new Player(B, code, { delay: 20, noAttack: true });
await pa.connectWithTicket();
await pb.connectWithTicket();
await pa.waitFor(() => (pa.state?.turn || 0) >= 3, 120000, "turn 3");

// ---------------------------------------------------------------- reconnect with a fresh ticket
say("reconnect", `--- turn ${pa.state.turn}: B closes its socket`);
pb.paused = true;
const promptBefore = pb.prompt;
pb.disconnect();
await sleep(1500);
say("reconnect", `A sees B connected=${pa.state.seats.find((x) => x.id === "1").connected}`);
const t1 = await ticket(B, code);
await pb.connect(t1.ticket);
await sleep(2500);
const idx = pb.messages.findLastIndex((x) => x.m.t === "hello");
const after = pb.messages.slice(idx);
say("reconnect", `B reconnects with a fresh ticket: raw order ${JSON.stringify(after.slice(0, 8).map((x) => x.m.t + (x.m.t === "prompt" ? (x.m.prompt ? ":" + x.m.prompt.kind + ":" + x.m.prompt.id : ":null") : "")))}; you=${pb.you}; prompt before leaving ${promptBefore ? promptBefore.kind + ":" + promptBefore.id : "null"}`);
say("reconnect", `A sees B connected=${pa.state.seats.find((x) => x.id === "1").connected}; B's state seq restarted at ${after.find((x) => x.m.t === "state")?.m.seq}`);
pb.paused = false;
if (pb.prompt) pb.onPrompt(pb.prompt);

// ---------------------------------------------------------------- the same ticket again
let pr = probe("ticket=" + encodeURIComponent(t1.ticket));
say("reused", `the ticket B just used, again: ${brief(pr)}; B's live socket still open=${pb.ws?.readyState === 1}`);

// ---------------------------------------------------------------- a valid fresh ticket in a second window
const t1b = await ticket(B, code);
pr = probe("ticket=" + encodeURIComponent(t1b.ticket), 3);
await sleep(500);
say("second window", `a fresh ticket for B while B is connected: ${brief(pr)}; B's first socket closed=${JSON.stringify(pb.closed)}`);
if (pb.closed) {
  say("second window", "B's first window was replaced; reconnecting B");
  pb.paused = false;
  await pb.connectWithTicket();
  await sleep(1500);
}

// ---------------------------------------------------------------- expired ticket
const t2 = await ticket(B, code);
say("expired", `ticket expiresAt ${t2.expiresAt}; waiting 62 s`);
await sleep(62000);
pr = probe("ticket=" + encodeURIComponent(t2.ticket));
say("expired", `used after expiry: ${brief(pr)}`);

// ---------------------------------------------------------------- tampered and wrong-secret tickets
const [h, c, sgn] = t1.ticket.split(".");
const claims = JSON.parse(Buffer.from(c, "base64url").toString());
const forged = h + "." + Buffer.from(JSON.stringify({ ...claims, seat: 0, jti: claims.jti + "x" })).toString("base64url") + "." + sgn;
pr = probe("ticket=" + encodeURIComponent(forged));
say("forged", `B's ticket with seat changed to 0 (signature kept): ${brief(pr)}`);
say("claims", `ticket claims: ${JSON.stringify({ ...claims, jti: "..." })}`);

// ---------------------------------------------------------------- a user who left the lobby
const t3 = await ticket(B, code);
let r = await call("POST", `/api/play/lobbies/${code}/leave`, { token: B.token });
say("left", `B leaves the started lobby mid-game: ${r.status} status=${r.json?.status} seats now=${JSON.stringify(r.json?.seats?.map((x) => x.seat + ":" + x.displayName))}`);
const t4 = await ticket(B, code);
say("left", `POST ticket after leaving: ${t4.status} ${t4.error || ""}`);
pb.paused = true;
pb.disconnect();
await sleep(1000);
pr = probe("ticket=" + encodeURIComponent(t3.ticket), 3);
const st = pr.messages.find((m) => m.t === "state");
say("left", `ticket issued before leaving, used after: ${brief(pr)}; it got seat ${pr.messages.find((m) => m.t === "hello")?.you} with hand ${st ? JSON.stringify(st.state.seats.find((x) => x.id === "1")?.hand?.length) + " cards visible" : "-"}`);
await sleep(1500);
say("left", `A's view of seat 1 after B left the lobby: ${JSON.stringify((({ lost, connected, userId, name }) => ({ lost, connected, userId, name }))(pa.state.seats.find((x) => x.id === "1")))}`);
const ex = await call("GET", `/api/play/bridge/lobbies/${code}`, { headers: {} });
say("left", `bridge lobby endpoint without the secret: ${ex.status}`);

// ---------------------------------------------------------------- end
pa.send({ t: "concede" });
await sleep(4000);
const lob = await call("GET", `/api/play/lobbies/${code}`, { token: A.token });
say("end", `A concedes: A got over=${JSON.stringify(pa.over)}; lobby status=${lob.json?.status} result=${JSON.stringify(lob.json?.result)}`);
const t5 = await ticket(A, code);
say("end", `POST ticket after the end: ${t5.status} ${t5.error || ""}`);

const rep = CHECK.report();
say("conformance", `messages: ${JSON.stringify(CHECK.counts)}; violations ${rep.length}`);
for (const x of rep) say("conformance", `${x.count}x ${x.rule}\n      sample: ${x.sample}`);
pa.disconnect();
await sleep(300);
process.exit(0);
