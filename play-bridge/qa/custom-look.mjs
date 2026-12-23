// QA: custom card art on single copies, a sleeve and a playmat, uploaded through the real endpoints, followed
// through lobby -> deck export -> bridge -> every seat's state, and the image URLs fetched as tablemate and stranger.
// Then the tablemate leaves mid-game and the owner concedes: the shared images must stop being served.
// node qa/custom-look.mjs <cards.json> <raphael.tsv> <caesar.tsv>
import { CHECK, call, createDeck, lobbyFor, loadCards, multipart, objectsOf, Player, png, register, say, sleep, ticket, tsvDeck } from "./lib.mjs";

const [cardsPath, tsvA, tsvB] = process.argv.slice(2);
const cards = loadCards(cardsPath);
const A = await register("Elrond");
const B = await register("Galadriel");
const C = await register("Gollum");

// ---------------------------------------------------------------- uploads
async function customArt(user, cardName, rgb) {
  const { raw, ctype } = multipart({ label: "QA " + cardName }, png(488, 680, rgb));
  const r = await call("POST", `/api/cards/${cards[cardName].id}/custom-printings`, { token: user.token, raw, ctype });
  say("upload", `custom art for ${cardName}: ${r.status} ${r.status === 201 ? "id " + r.json.id : r.text}`);
  return r.json.id;
}
async function look(user, kind, w, h) {
  const { raw, ctype } = multipart({ kind, label: "QA " + kind }, png(w, h, [0x80, 0x10, 0x40]));
  const r = await call("POST", "/api/play/looks", { token: user.token, raw, ctype });
  say("upload", `look ${kind}: ${r.status} ${r.status === 201 || r.status === 200 ? "id " + r.json.id : r.text}`);
  return r.json.id;
}
const lines = tsvDeck(tsvA);
const commander = lines.find((l) => l.board === "commander").name;
const artCommander = await customArt(A, commander, [0xc0, 0x20, 0x20]);
const artMountain = await customArt(A, "Mountain", [0x20, 0xc0, 0x20]);
const artSwamp = await customArt(A, "Swamp", [0x20, 0x20, 0xc0]);
const sleeve = await look(A, "sleeve", 500, 700);
const playmat = await look(A, "playmat", 1200, 700);

// Deck A: commander with custom art; one Mountain and one Swamp copy with custom art, the rest plain.
const deckLines = [];
for (const l of lines) {
  if (l.board === "commander") deckLines.push({ ...l, custom: artCommander });
  else if (l.name === "Mountain" || l.name === "Swamp") {
    deckLines.push({ name: l.name, qty: 1, board: "main", custom: l.name === "Mountain" ? artMountain : artSwamp, copy: 1 });
    deckLines.push({ name: l.name, qty: l.qty - 1, board: "main", copy: 2 });
  } else deckLines.push(l);
}
const deckA = await createDeck(A, cards, "Raphael custom", deckLines);
const deckB = await createDeck(B, cards, "Caesar plain", tsvDeck(tsvB));
let r = await call("PUT", `/api/decks/${deckA}/look`, { token: A.token, body: { sleeveId: sleeve, playmatId: playmat } });
say("upload", `PUT deck look: ${r.status} ${r.text}`);

const urls = {
  commanderArt: `/api/custom-printings/${artCommander}/image`,
  mountainArt: `/api/custom-printings/${artMountain}/image`,
  swampArt: `/api/custom-printings/${artSwamp}/image`,
  sleeve: `/api/play/looks/${sleeve}/image`,
  playmat: `/api/play/looks/${playmat}/image`,
};
async function fetchAll(label, user) {
  const out = [];
  for (const [k, u] of Object.entries(urls)) {
    const x = await call("GET", u, { token: user?.token });
    out.push(`${k}=${x.status}`);
  }
  say("http", `${label}: ${out.join(" ")}`);
}
await fetchAll("before any lobby: tablemate-to-be B", B);

// ---------------------------------------------------------------- lobby and game
const { code } = await lobbyFor([A, B], [deckA, deckB]);
// /decks answers with the caller's own seat only (2026-12-23): A reads its own export, and B must not get A's.
const exp = await call("GET", `/api/play/lobbies/${code}/decks`, { token: A.token });
const expA = exp.json?.find((d) => d.seat === 0);
say("export", `GET /decks as A: ${exp.status}; seat 0 sleeve=${expA?.sleeve} playmat=${expA?.playmat}`);
const expB = await call("GET", `/api/play/lobbies/${code}/decks`, { token: B.token });
say("export", `GET /decks as B: ${expB.status}; seats in the answer ${JSON.stringify((expB.json || []).map((d) => d.seat))} (${(expB.json || []).some((d) => d.seat === 0) ? "FAIL: B was sent A's deck" : "ok: not A's deck"})`);
for (const c of (expA?.cards || []).filter((c) => c.image.custom)) say("export", `  custom entry: ${c.name} x${c.quantity} ${c.board} ${c.setCode}/${c.collectorNumber} image=${JSON.stringify(c.image)}`);
say("export", `  plain Mountain entry: ${JSON.stringify((expA?.cards || []).find((c) => c.name === "Mountain" && !c.image.custom))}`);

await fetchAll("B seated (game started)", B);
await fetchAll("stranger C", C);
await fetchAll("signed out", null);

const pa = new Player(A, code, { delay: 20, noAttack: true });
const pb = new Player(B, code, { delay: 20, noAttack: true });
await pa.connectWithTicket();
await pb.connectWithTicket();
await pa.waitFor(() => pa.state && pb.state, 20000, "states");

function lookCheck(label) {
  for (const p of [pa, pb]) {
    const s = p.state;
    const seatA = s.seats.find((x) => x.id === "0");
    const seatB = s.seats.find((x) => x.id === "1");
    const cmd = [...seatA.command, ...seatA.battlefield, ...s.stack, ...seatA.graveyard, ...seatA.exile].find((o) => o.name === commander);
    say("look", `${label} viewer ${p.you}: seat0 sleeve ${seatA.sleeve === urls.sleeve ? "OK" : "WRONG " + seatA.sleeve} playmat ${seatA.playmat === urls.playmat ? "OK" : "WRONG " + seatA.playmat}; seat1 sleeve=${seatB.sleeve} playmat=${seatB.playmat}; commander ${cmd ? JSON.stringify(cmd.image) : "not visible"}`);
  }
}
lookCheck("start");

// Track every Mountain/Swamp object of seat 0 in every view.
const seen = {}; // id -> {name, images:Set, viewers:Set, zones:Set}
for (const p of [pa, pb]) {
  p.onMessage = (m) => {
    if (m.t !== "state") return;
    for (const seat of m.state.seats) {
      for (const z of ["hand", "battlefield", "graveyard", "exile", "command"]) {
        for (const o of seat[z] || []) {
          if (o.owner !== "0" || !["Mountain", "Swamp", commander].includes(o.name)) continue;
          const e = (seen[o.id] = seen[o.id] || { name: o.name, images: new Set(), viewers: new Set(), zones: new Set() });
          e.images.add(o.image ? o.image.normal : "null");
          e.viewers.add(p.you);
          e.zones.add(z);
        }
      }
    }
  };
}

// ---------------------------------------------------------------- play a while (nobody attacks, so the game lasts)
const deadline = Date.now() + 240000;
await pa.waitFor(() => pa.state?.stage === "playing", 30000, "playing");
lookCheck("first playing state");
while (Date.now() < deadline && (pa.state?.turn || 0) < 14 && !pa.over) await sleep(300);
lookCheck("after play");
await fetchAll("B seated, mid-game", B);

say("look", "seat 0 basic lands and commander objects seen: ");
for (const [id, e] of Object.entries(seen)) say("look", `  ${e.name} ${id.slice(0, 8)} images=${[...e.images].join(" | ")} viewers=${[...e.viewers]} zones=${[...e.zones]}`);
const customM = Object.values(seen).filter((e) => e.name === "Mountain" && [...e.images].includes(urls.mountainArt));
const customS = Object.values(seen).filter((e) => e.name === "Swamp" && [...e.images].includes(urls.swampArt));
const changed = Object.values(seen).filter((e) => e.images.size > 1);
say("look", `objects showing the custom Mountain art: ${customM.length}; custom Swamp art: ${customS.length}; objects whose image changed: ${changed.length}`);

// ---------------------------------------------------------------- B leaves mid-game: shared art stops
r = await call("POST", `/api/play/lobbies/${code}/leave`, { token: B.token });
say("leave", `B leaves the started lobby: ${r.status} status=${r.json?.status}`);
await fetchAll("B after leaving mid-game", B);

// ---------------------------------------------------------------- end
pa.send({ t: "concede" });
await pa.waitFor(() => pa.over, 15000, "over");
await sleep(3000);
const lob = await call("GET", `/api/play/lobbies/${code}`, { token: A.token });
say("end", `A concedes: over for A=${JSON.stringify(pa.over)}; lobby status=${lob.json?.status} result=${JSON.stringify(lob.json?.result)}`);
await fetchAll("B after the game closed", B);
await fetchAll("A (owner) after the game closed", A);

const rep = CHECK.report();
say("conformance", `messages: ${JSON.stringify(CHECK.counts)}; violations ${rep.length}`);
for (const x of rep) say("conformance", `${x.count}x ${x.rule}\n      sample: ${x.sample}`);
for (const p of [pa, pb]) p.disconnect();
await sleep(300);
process.exit(0);
