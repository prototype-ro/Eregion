// Cards, manual faces, liveness and face-down ids, live on a dev-mode bridge with manual actions on
// (BRIDGE_MANUAL_ENGINE=on, the XMage server running play-engine-ext).
//
//   QA_BRIDGE=ws://127.0.0.1:8799 QA_DEV_DECKS=<the bridge's BRIDGE_DEV_DECKS> node qa/cards-live.mjs [cards] [liveness] [facedown]
//
// cards    : a fetch-land search answered by one pick, a creature-type choice with `suggested`, a modal card with a
//            spell front moved to the battlefield by hand, and `back: true`
// liveness : beat, resync cooldown, nudge, a second attach to the same seat (4409), the stale-view counter
// facedown : a face-down permanent as its controller and as the other player see it (ids, no name, no image)
import { check, debugRoom, drive, endGame, open2, report, say, Seat, sleep, verdict } from "./live-lib.mjs";

const which = process.argv.slice(2);
const want = (name) => which.length === 0 || which.includes(name);
const all = (st) => (st ? [...st.stack, ...st.seats.flatMap((s) => [...(s.hand || []), ...s.battlefield, ...s.graveyard, ...s.exile, ...s.command])] : []);

// ---------------------------------------------------------------- cards: h, i, j
async function cards() {
  const deck = [["Forest", 30], ["Evolving Wilds", 10], ["Adaptive Automaton", 10], ["Shatterskull Smashing // Shatterskull, the Hammer Pass", 8], ["Kazandu Mammoth // Kazandu Valley", 8], ["Grizzly Bears", 14], ["Elvish Mystic", 6]];
  const [A, B, code] = await open2("cards", [deck, deck]);
  const seats = [A, B];
  const did = {};
  const note = { search: [], types: null };
  let actor = null;
  const handler = async (s, p, st) => {
    if (st.stage !== "playing") return;
    if (!actor) actor = seats.find((x) => x.id === st.activeSeat);
    if (s !== actor) return;
    if (p.kind === "pick" && did.wilds && !did.searched) {
      const cand = [...(p.shown || []), ...all(st)].filter((o) => p.objects.includes(o.id));
      note.search.push({ text: p.text, min: p.min, max: p.max, optional: p.optional, objects: p.objects.length, shown: (p.shown || []).length, names: [...new Set(cand.map((o) => o.name))] });
      did.searched = true;
      note.promptsAtPick = s.frames.filter((f) => f.m.t === "prompt" && f.m.prompt).length;
      note.forestsBefore = s.field("Forest").length;
      return { kind: "pick", ids: [p.objects[0]] };
    }
    if (p.kind === "pick" && did.searched && !did.searchDone) {
      note.search.push({ again: true, text: p.text, min: p.min, max: p.max, objects: p.objects.length });   // a second question for the same search
      return;
    }
    if (p.kind === "choice" && did.automaton && !note.types) {
      const label = (k) => p.options.find((o) => o.key === k)?.label;
      note.types = { text: p.text, options: p.options.length, min: p.min, max: p.max, suggested: p.suggested, suggestedLabels: (p.suggested || []).map(label) };
      note.types.firstOptions = p.options.slice(0, 6).map((o) => o.label);
      note.types.bearOption = p.options.find((o) => o.key === "Bear");
      return { kind: "choice", keys: ["Bear"] };
    }
    if (p.kind !== "priority" || st.activeSeat !== s.id) return;
    if (st.stack.length) return { kind: "pass" };
    if (!did.drawn) {
      did.drawn = true;
      note.drawn = await s.drawUntil({ Forest: 3, "Evolving Wilds": 1, "Adaptive Automaton": 1, "Shatterskull Smashing": 2, "Kazandu Mammoth": 2, "Grizzly Bears": 1 });
    }
    // h: play Evolving Wilds, crack it, one pick
    if (!did.wildsPlayed) {
      did.wildsPlayed = true;
      const w = s.hand("Evolving Wilds").find((o) => o.canAct);
      note.wildsCanAct = !!w;
      if (w) return { kind: "act", object: w.id };
    }
    if (!did.wilds) {
      const w = s.field("Evolving Wilds").find((o) => o.canAct);
      if (w) {
        did.wilds = true;
        return { kind: "act", object: w.id };
      }
    }
    if (did.searched && !did.searchDone) {
      did.searchDone = true;
      await s.waitFor(() => s.field("Forest").length > note.forestsBefore, 4000, "the fetched Forest");
      const f = s.field("Forest");
      note.searchResult = { forests: f.length, tapped: f.filter((o) => o.tapped).length, wildsLeft: s.field("Evolving Wilds").length,
        promptsSincePick: s.frames.filter((x) => x.m.t === "prompt" && x.m.prompt).length - note.promptsAtPick, nextPrompt: p.kind + " " + p.flow };
    }
    // i: Adaptive Automaton, "choose a creature type"
    if (!did.automaton) {
      did.automaton = true;
      await s.put("Forest", 3);
      await sleep(200);
      const a = s.hand("Adaptive Automaton").find((o) => o.canAct);
      note.automatonCanAct = !!a;
      if (a) return { kind: "act", object: a.id };
    }
    // j: faces by hand
    if (!did.faces) {
      did.faces = true;
      const f = {};
      const smash = s.hand("Shatterskull Smashing");
      f.smashKeys = smash[0]?.manual;
      f.smashOther = smash[0]?.otherFace && { name: smash[0].otherFace.name, typeLine: smash[0].otherFace.typeLine };
      let before = new Set(s.me().battlefield.map((o) => o.id));
      f.smashMove = await s.manual({ kind: "move", object: smash[0].id, to: "battlefield" });
      await s.waitFor(() => s.me().battlefield.some((o) => !before.has(o.id)), 5000, "the moved card");
      f.smashAs = s.me().battlefield.filter((o) => !before.has(o.id)).map((o) => ({ name: o.name, typeLine: o.typeLine, image: o.image && { face: o.image.face, normal: o.image.normal } }));
      f.smashSeenByOther = (seats.find((x) => x !== s).state.seats.find((z) => z.id === s.id).battlefield || []).filter((o) => !before.has(o.id)).map((o) => o.name);
      const mam = s.hand("Kazandu Mammoth");
      f.mammothKeys = mam[0]?.manual;
      f.mammothOther = mam[0]?.otherFace && { name: mam[0].otherFace.name, typeLine: mam[0].otherFace.typeLine };
      before = new Set(s.me().battlefield.map((o) => o.id));
      f.backMove = await s.manual({ kind: "move", object: mam[0].id, to: "battlefield", back: true });
      await s.waitFor(() => s.me().battlefield.some((o) => !before.has(o.id)), 5000, "the moved card");
      f.backAs = s.me().battlefield.filter((o) => !before.has(o.id)).map((o) => ({ name: o.name, typeLine: o.typeLine, image: o.image && { face: o.image.face, normal: o.image.normal } }));
      before = new Set(s.me().battlefield.map((o) => o.id));
      f.frontMove = await s.manual({ kind: "move", object: mam[1].id, to: "battlefield" });
      await s.waitFor(() => s.me().battlefield.some((o) => !before.has(o.id)), 5000, "the moved card");
      f.frontAs = s.me().battlefield.filter((o) => !before.has(o.id)).map((o) => o.name);
      // refusals
      f.backToGraveyard = await s.manual({ kind: "move", object: smash[1].id, to: "graveyard", back: true });
      f.backFaceDown = await s.manual({ kind: "move", object: smash[1].id, to: "battlefield", back: true, faceDown: true });
      const bear = s.hand("Grizzly Bears")[0];
      f.bearKeys = bear?.manual;
      f.bearBack = bear ? await s.manual({ kind: "move", object: bear.id, to: "battlefield", back: true }) : null;
      f.logs = s.logs.filter((l) => /\(manual\)/.test(l) && /Shatterskull|Kazandu/.test(l));
      f.asked = s.asideAnswers;
      note.faces = f;
      did.done = true;
      return "wait";
    }
  };
  const ok = await drive(seats, handler, () => !!did.done, 120000);
  if (!ok) say("cards: the script did not finish: " + JSON.stringify({ did, turn: A.state?.turn, step: A.state?.step, prompt: actor?.prompt && { kind: actor.prompt.kind, text: actor.prompt.text }, errors: [...A.errors, ...B.errors].slice(0, 3) }));
  // h
  if (!did.searched) {
    verdict("h", "SETUP", "search: Evolving Wilds gave no pick prompt", { wildsCanAct: note.wildsCanAct, did, drawn: note.drawn });
  } else {
    const first = note.search[0];
    check("h", note.search.length === 1 && note.searchResult && note.searchResult.forests === note.forestsBefore + 1 && note.searchResult.wildsLeft === 0,
      "Evolving Wilds: the library search is one pick prompt, answered by one pick; the land arrives", { prompt: first, more: note.search.slice(1), result: note.searchResult });
    check("h", first.names.length > 0 && first.shown > 0, "the candidates come in `shown` with their names (cards from the library)", first);
  }
  // i
  if (!note.types) {
    verdict("i", "SETUP", "creature type: Adaptive Automaton gave no choice prompt", { canAct: note.automatonCanAct, did });
  } else {
    const t = note.types;
    check("i", t.options >= 16 && Array.isArray(t.suggested) && t.suggested.length >= 1 && t.suggested.length <= 8, "the creature-type choice carries `suggested` (at most 8 keys of its many options)", t);
    check("i", (t.suggested || []).join() === "Bear,Construct,Elephant,Druid,Elf", "the suggestions are the deck's own subtypes, the most common first (14 Bears, 10 Constructs, 8 Elephants, 6 Elf Druids)", t.suggestedLabels);
    const chosen = A.logs.find((l) => /has chosen/.test(l));
    check("i", /has chosen Bear/.test(chosen || ""), "answering with a suggested key chooses that type", chosen);
    say("cards: the engine's option order and labels: " + JSON.stringify(t.firstOptions) + " ... " + JSON.stringify(t.bearOption));
  }
  // j
  const f = note.faces;
  if (!f) {
    verdict("j", "SETUP", "faces: the manual moves were not reached", { did });
  } else {
    check("j", f.smashMove.status === "done" && f.smashAs.length === 1 && f.smashAs[0].name === "Shatterskull, the Hammer Pass" && /Land/.test(f.smashAs[0].typeLine),
      "a modal card with a spell front (Shatterskull Smashing) moved to the battlefield by hand enters as its back, a land", { status: f.smashMove, as: f.smashAs, otherPlayerSees: f.smashSeenByOther, keys: f.smashKeys });
    check("j", Array.isArray(f.mammothKeys) && f.mammothKeys.includes("toBattlefieldBack") && f.backMove.status === "done" && f.backAs.length === 1 && f.backAs[0].name === "Kazandu Valley",
      "back: true puts Kazandu Mammoth onto the battlefield as Kazandu Valley; the hand card offered toBattlefieldBack", { keys: f.mammothKeys, otherFace: f.mammothOther, status: f.backMove, as: f.backAs });
    check("j", f.smashAs[0]?.image?.face === "back" && /img\.example\/Shatterskull.*Hammer/.test(f.smashAs[0].image.normal) && f.backAs[0]?.image?.face === "back" && /img\.example\/Kazandu%20Valley/.test(f.backAs[0].image.normal),
      "both show the back picture of their own deck entry (face: back), not a looked-up printing", { smash: f.smashAs[0]?.image, valley: f.backAs[0]?.image });
    check("j", f.frontMove.status === "done" && f.frontAs.join() === "Kazandu Mammoth", "without back the same card enters as its front", { status: f.frontMove, as: f.frontAs });
    check("j", f.backToGraveyard.status === "refused" && f.backFaceDown.status === "refused", "back: true is refused with another destination and with faceDown", { graveyard: f.backToGraveyard, faceDown: f.backFaceDown });
    check("j", f.bearBack && f.bearBack.status === "refused" && !(f.bearKeys || []).includes("toBattlefieldBack"), "a one-faced card does not offer toBattlefieldBack and back: true is refused", { keys: f.bearKeys, status: f.bearBack });
    say("cards: manual log lines: " + JSON.stringify(f.logs) + "; asked on the way: " + JSON.stringify(f.asked));
  }
  const errs = [...A.errors, ...B.errors];
  check("h", errs.length === 0, "cards: no error frames", errs.slice(0, 3));
  endGame(seats);
  await sleep(800);
}

// ---------------------------------------------------------------- liveness: k
async function liveness() {
  const deck = [["Forest", 40], ["Grizzly Bears", 30]];
  const [A, B, code] = await open2("live", [deck, deck]);
  const seats = [A, B];
  let P = null;
  let O = null;
  const ok = await drive(seats, async (s, p, st) => {
    if (st.stage !== "playing") return;
    P = seats.find((x) => x.id === st.activeSeat);
    O = seats.find((x) => x !== P);
    return "wait";
  }, () => !!P, 60000);
  if (!ok) {
    verdict("k", "SETUP", "liveness: no first priority prompt", { turn: A.state?.turn });
    endGame(seats);
    return;
  }
  const open = P.prompt;
  // beat
  let n = P.beats;
  P.send({ t: "beat" });
  await P.waitFor(() => P.beats > n, 3000, "beat");
  check("k", P.beats === n + 1, "{t:'beat'} is answered with {t:'beat'}", P.frames.filter((f) => f.m.t === "beat").slice(-1));
  // resync cooldown
  const states = (s) => s.frames.filter((f) => f.m.t === "state").length;
  const prompts = (s) => s.frames.filter((f) => f.m.t === "prompt").length;
  await sleep(2200);
  let s0 = states(P);
  let p0 = prompts(P);
  for (let i = 0; i < 5; i++) P.send({ t: "resync" });
  await sleep(1200);
  const burst = { states: states(P) - s0, prompts: prompts(P) - p0 };
  await sleep(1200);                                   // 2.4 s after the burst
  s0 = states(P);
  P.send({ t: "resync" });
  await sleep(600);
  const later = states(P) - s0;
  check("k", burst.states === 1 && burst.prompts === 1 && later === 1, "five resyncs at once get one state and one prompt; one more after 2 s is answered again", { burst, later });
  check("k", P.prompt && P.prompt.id === open.id, "the prompt sent again by resync is the open one", { before: open.id, now: P.prompt?.id });
  // nudge
  const logsBefore = O.logs.length;
  O.send({ t: "nudge", seat: P.id });
  await P.waitFor(() => P.nudged.length === 1, 3000, "nudged");
  await sleep(200);
  const line = [...O.logs.slice(logsBefore)].find((l) => /nudges/.test(l));
  check("k", P.nudged.length === 1 && P.nudged[0].by === O.id && P.nudged[0].awayInMs > 0 && O.nudged.length === 0 && !!line,
    "a nudge reaches the nudged seat only, with awayInMs, and everyone's log", { nudged: P.nudged[0], log: line });
  let e0 = O.errors.length;
  O.send({ t: "nudge", seat: P.id });
  await O.waitFor(() => O.errors.length > e0, 3000, "nudge refused");
  check("k", O.errors.length === e0 + 1 && O.errors[e0].code === "nudge_refused" && P.nudged.length === 1, "a second nudge within 20 s is refused (nudge_refused)", O.errors[e0]);
  e0 = P.errors.length;
  P.send({ t: "nudge", seat: P.id });
  await P.waitFor(() => P.errors.length > e0, 3000, "self nudge refused");
  check("k", P.errors.length === e0 + 1 && P.errors[e0].code === "nudge_refused", "a seat cannot nudge itself", P.errors[e0]);
  // "I am here"
  n = P.beats;
  P.send({ t: "beat", here: true });
  await P.waitFor(() => P.beats > n, 3000, "beat here");
  check("k", P.beats === n + 1, "{t:'beat',here:true} is answered with a beat too", null);
  // a second attach to the same seat
  P.send({ t: "flow", hold: true });
  await sleep(300);
  const P2 = await new Seat(code, Number(P.id), P.name + "2").connect();
  await P.waitFor(() => !!P.closed, 5000, "the first window to be closed");
  await P2.waitFor(() => !!P2.prompt, 5000, "the second window's prompt");
  await sleep(400);
  const replaced = P.errors.find((e) => e.code === "replaced");
  check("k", !!P.closed && P.closed.code === 4409 && !!replaced, "a second attach to the same seat closes the first with 4409 and error replaced", { close: P.closed, error: replaced });
  const order = P2.frames.filter((f) => ["hello", "state", "prompt", "flow"].includes(f.m.t)).slice(0, 4).map((f) => f.m.t + (f.m.t === "flow" ? ":" + f.m.hold : ""));
  check("k", order.join() === "hello,state,prompt,flow:true" && P2.prompt.id === open.id, "the new window gets hello, state, the open prompt, then the seat's Hold state", { order, prompt: P2.prompt?.id });
  // the stale-view counter
  const room = await debugRoom(code);
  const counters = room?.seats?.map((x) => ({ seat: x.seat, staleViewsDropped: x.staleViewsDropped, connected: x.connected, open: x.open }));
  check("k", !!counters && counters.every((x) => typeof x.staleViewsDropped === "number"), "the stale-view counter is kept per seat (/debug/rooms)", counters);
  P2.send({ t: "concede" });
  await sleep(800);
}

// ---------------------------------------------------------------- facedown: l
async function facedown() {
  // Seat 0 hides: Gathan Raiders (morph) cast face down and Hill Giant put face down by hand. Seat 1 watches.
  const SECRET = ["Gathan Raiders", "Hill Giant"];
  const [Hd, W, code] = await open2("fd", [[["Mountain", 30], ["Gathan Raiders", 20], ["Hill Giant", 20]], [["Island", 40], ["Grizzly Bears", 30]]], { names: ["Hider", "Watcher"] });
  const seats = [Hd, W];
  const did = {};
  const note = {};
  const mine = () => Hd.me().battlefield.filter((o) => o.faceDown);
  const theirs = () => W.state.seats.find((z) => z.id === Hd.id).battlefield.filter((o) => o.faceDown);
  const handler = async (s, p, st) => {
    if (st.stage !== "playing") return;
    if (s === Hd && p.kind === "choice" && did.cast && !did.chose) {
      did.chose = true;
      const o = p.options.find((x) => /morph|face.?down/i.test(x.label)) || p.options[0];
      note.castChoice = p.options.map((x) => x.label);
      return { kind: "choice", keys: [o.key] };
    }
    if (p.kind !== "priority") return;
    if (st.stack.length) return { kind: "pass" };
    if (s !== Hd || st.activeSeat !== s.id) return;
    if (!did.setup) {
      did.setup = true;
      await s.drawUntil({ Mountain: 3, "Gathan Raiders": 1, "Hill Giant": 1 });
      await s.put("Mountain", 3);
      await sleep(200);
      const raider = s.hand("Gathan Raiders").find((o) => o.canAct);
      note.raiderActions = raider?.actions;
      if (raider) {
        did.cast = true;
        return { kind: "act", object: raider.id };
      }
    }
    if (did.cast && !did.hand) {
      did.hand = true;
      await s.waitFor(() => mine().length === 1, 4000, "the morph on the battlefield");
      const giant = s.hand("Hill Giant")[0];
      note.giantKeys = giant?.manual;
      note.byHand = await s.manual({ kind: "move", object: giant.id, to: "battlefield", faceDown: true });
      await s.waitFor(() => mine().length === 2, 4000, "the second face-down card");
      await W.waitFor(() => theirs().length === 2, 4000, "the watcher's view");
      did.done = true;
      return "wait";
    }
  };
  const ok = await drive(seats, handler, () => !!did.done, 120000);
  if (!ok || mine().length === 0) {
    verdict("l", "SETUP", "face down: no face-down permanent was made", { did, note, turn: Hd.state?.turn, step: Hd.state?.step, prompt: Hd.prompt && Hd.prompt.kind, errors: [...Hd.errors, ...W.errors].slice(0, 3) });
    endGame(seats);
    return;
  }
  const own = mine();
  const seen = theirs();
  const ownIds = own.map((o) => o.id);
  const seenIds = seen.map((o) => o.id);
  const stackOf = (seat) => {
    const seenOnStack = new Map();
    for (const f of seat.frames) if (f.m.t === "state") for (const o of f.m.state.stack) if (o.faceDown && !seenOnStack.has(o.id)) seenOnStack.set(o.id, { id: o.id, name: o.name, kind: o.kind, image: o.image && o.image.normal, typeLine: o.typeLine, power: o.power });
    return [...seenOnStack.values()];
  };
  note.stackSeen = { hider: stackOf(Hd), watcher: stackOf(W) };
  check("l", own.every((o) => SECRET.some((n) => o.name.includes(n)) && o.image) && own.every((o) => o.power === "2" && o.toughness === "2"),
    "the controller sees its face-down permanents as what they are, 2/2, with their image", own.map((o) => ({ id: o.id.slice(0, 8), name: o.name, pt: o.power + "/" + o.toughness, image: !!o.image })));
  check("l", seen.length === own.length && seen.every((o) => o.name === "" && o.image === null && o.typeLine === "" && o.rulesText === "" && o.manaCost === "" && o.power === "2" && o.toughness === "2" && !o.otherFace),
    "the other player gets them blank: no name, no image, no type, no text, no cost; 2/2", seen.map((o) => ({ id: o.id.slice(0, 8), name: o.name, image: o.image, typeLine: o.typeLine, pt: o.power + "/" + o.toughness })));
  check("l", seenIds.every((id) => !ownIds.includes(id)) && new Set(seenIds).size === seenIds.length, "id aliasing: the other player's ids for them are not the engine's ids", { controller: ownIds.map((x) => x.slice(0, 8)), other: seenIds.map((x) => x.slice(0, 8)) });
  const stackOk = note.stackSeen.hider.length === 1 && note.stackSeen.watcher.length === 1 && note.stackSeen.watcher[0].name === "" && note.stackSeen.watcher[0].image === null && note.stackSeen.watcher[0].id !== note.stackSeen.hider[0].id;
  check("l", !!stackOk, "the face-down spell on the stack was blank for the other player too, under its own id", note.stackSeen);
  // nothing sent to the watcher names the hidden cards, or carries the engine's ids for them
  const sent = W.frames.filter((f) => f.m.t !== "(closed)").map((f) => JSON.stringify(f.m));
  const leaksName = sent.filter((x) => SECRET.some((n) => x.includes(n) || x.includes(encodeURIComponent(n)) || x.includes(n.replace(/ /g, "_"))));
  const leaksId = sent.filter((x) => ownIds.some((id) => x.includes(id)));
  check("l", leaksName.length === 0, `none of the ${sent.length} frames sent to the other player names a hidden card or its image`, leaksName.slice(0, 2).map((x) => x.slice(0, 300)));
  check("l", leaksId.length === 0, "none of them carries the engine's id of a face-down permanent", leaksId.slice(0, 2).map((x) => x.slice(0, 300)));
  // the alias is read back: the watcher points at one, and taps one by hand
  const pBefore = Hd.presence.length;
  W.send({ t: "presence", act: { kind: "point", object: seenIds[0] } });
  await Hd.waitFor(() => Hd.presence.length > pBefore, 3000, "the pointer");
  const got = Hd.presence[pBefore];
  check("l", !!got && ownIds.includes(got.act.object), "a pointer the other player puts on its alias reaches the controller under the engine's id", got);
  const wBefore = W.presence.length;
  Hd.send({ t: "presence", act: { kind: "point", object: ownIds[1] } });
  await W.waitFor(() => W.presence.filter((x) => x.seat === Hd.id).length > 0, 3000, "the pointer back");
  const back = W.presence.slice(wBefore).find((x) => x.seat === Hd.id);
  check("l", !!back && seenIds.includes(back.act.object) && !ownIds.includes(back.act.object), "the controller's pointer reaches the other player under that player's alias", back);
  // turned face up: the alias goes, the engine's id shows
  const up = own.find((o) => o.name.includes("Hill Giant"));
  const upAlias = seen.find((o) => !o.tapped && seenIds.indexOf(o.id) === ownIds.indexOf(up.id))?.id;
  const r = await Hd.manual({ kind: "face", object: up.id, down: false });
  await W.waitFor(() => theirs().length === 1, 4000, "one left face down");
  const field = W.state.seats.find((z) => z.id === Hd.id).battlefield;
  const shown = field.find((o) => o.id === up.id);
  check("l", r.status === "done" && !!shown && shown.name === "Hill Giant" && !!shown.image && theirs().length === 1 && field.filter((o) => seenIds.includes(o.id)).length === 1,
    "turned face up it arrives under the engine's id with its name and image; its alias is gone", { status: r, shown: shown && { id: shown.id.slice(0, 8), name: shown.name }, stillDown: theirs().map((o) => o.id.slice(0, 8)), aliasWas: upAlias && upAlias.slice(0, 8) });
  // an action by hand on the alias: queued while the controller has priority, done at the watcher's own priority
  const downAlias = theirs()[0];
  note.seenKeys = downAlias.manual;
  const move = await W.manual({ kind: "move", object: downAlias.id, to: "hand" });
  check("l", move.status === "refused", "the other player cannot move a hidden face-down card", move);
  W.send({ t: "manual", id: "aliastap", action: { kind: "tap", object: downAlias.id, tapped: true } });
  await W.waitFor(() => W.manualStatus.has("aliastap"), 20000, "the tap's first status");
  const first = W.manualStatus.get("aliastap")?.status;
  Hd.fresh = !!Hd.prompt;                    // the controller's open prompt is answered now: it ends its turn
  await drive(seats, async (s, p, st) => {
    if (p.kind === "priority" && s === W && st.activeSeat === W.id) return "wait";
  }, () => W.manualStatus.get("aliastap")?.status === "done" || W.manualStatus.get("aliastap")?.status === "refused", 40000);
  await Hd.waitFor(() => mine().some((o) => o.tapped), 3000, "tapped");
  check("l", W.manualStatus.get("aliastap")?.status === "done" && mine().length === 1 && mine()[0].tapped && mine()[0].name.includes("Gathan Raiders"),
    "an action by hand on the alias (tap) lands on the right permanent", { first, last: W.manualStatus.get("aliastap"), keys: note.seenKeys, controllerSees: mine().map((o) => ({ name: o.name, tapped: o.tapped })) });
  const errs = [...Hd.errors, ...W.errors];
  check("l", errs.length === 0, "facedown: no error frames", errs.slice(0, 3));
  say("facedown: cast choice " + JSON.stringify(note.castChoice) + "; hand keys of Hill Giant " + JSON.stringify(note.giantKeys) + "; by hand " + JSON.stringify(note.byHand));
  endGame(seats);
  await sleep(800);
}

if (want("cards")) await cards();
if (want("liveness")) await liveness();
if (want("facedown")) await facedown();
const failed = report("cards-live");
setTimeout(() => process.exit(failed ? 1 : 0), 500);
