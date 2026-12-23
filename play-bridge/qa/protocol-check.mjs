// QA: validates every message the bridge sends against docs/play/protocol.md, field by field.
// Exactly the fields the protocol lists (an extra field is a violation: "Adapters do not invent fields"),
// their types, nullability, enum values, and that ids a prompt refers to exist in the receiver's last
// state or in the prompt's `shown`.

const STAGES = ["pregame", "playing", "over"];
const PHASES = ["beginning", "main1", "combat", "main2", "ending"];
const KINDS = ["card", "token", "spell", "ability", "emblem"];
const COLORS = ["W", "U", "B", "R", "G", "C"];
const PASS_UNTIL = ["nextStep", "stackEmpty", "endOfTurn", "myTurn", "endStep", "nextMain", "endStepBeforeMyTurn"];
const FLOWS = ["respond", "main", "afterCombat", "combat", "held"];
const MANUAL_STATUS = ["asking", "queued", "done", "refused", "denied"];
const MANUAL_LEVELS = ["strict", "relaxed", "free"];
const SEAT_MANUAL = ["life", "counters", "draw", "mill", "scry", "surveil", "shuffle", "untapAll", "token"];
const OBJECT_MANUAL = ["toHand", "toGraveyard", "toExile", "toLibraryTop", "toLibraryBottom", "toBattlefield", "toBattlefieldBack", "toBattlefieldFaceDown", "tap", "untap", "counters", "pt", "control", "tokenCopy", "faceDown", "faceUp", "transform", "flip", "reveal"];
const PROMPT_KINDS = ["priority", "yesNo", "pick", "choice", "number", "mana", "attackers", "blockers", "order", "piles", "distribute", "mulligan"];

export class Checker {
  constructor() {
    this.violations = new Map(); // rule -> {count, sample}
    this.counts = {};
    this.promptSamples = {};
  }

  v(rule, sample) {
    const e = this.violations.get(rule);
    if (e) e.count++;
    else this.violations.set(rule, { count: 1, sample: typeof sample === "string" ? sample : JSON.stringify(sample) });
  }

  report() {
    return [...this.violations.entries()].map(([rule, e]) => ({ rule, count: e.count, sample: e.sample.slice(0, 700) }));
  }

  // ------------------------------------------------------------------ helpers
  keys(o, allowed, where, required = allowed) {
    if (o === null || typeof o !== "object" || Array.isArray(o)) {
      this.v(`${where}: not an object`, o);
      return false;
    }
    for (const k of Object.keys(o)) if (!allowed.includes(k)) this.v(`${where}: extra field "${k}"`, o);
    for (const k of required) if (!(k in o)) this.v(`${where}: missing field "${k}"`, o);
    return true;
  }
  str(v, where, o, nullable = false) {
    if (v === null && nullable) return;
    if (typeof v !== "string") this.v(`${where}: expected string${nullable ? "|null" : ""}, got ${v === null ? "null" : typeof v}`, o);
  }
  num(v, where, o, nullable = false) {
    if (v === null && nullable) return;
    if (typeof v !== "number" || !Number.isFinite(v)) this.v(`${where}: expected number, got ${v === null ? "null" : typeof v}`, o);
  }
  bool(v, where, o) {
    if (typeof v !== "boolean") this.v(`${where}: expected boolean, got ${v === null ? "null" : typeof v}`, o);
  }
  arr(v, where, o) {
    if (!Array.isArray(v)) {
      this.v(`${where}: expected array, got ${v === null ? "null" : typeof v}`, o);
      return false;
    }
    return true;
  }
  record(v, where, o, keyCheck) {
    if (v === null || typeof v !== "object" || Array.isArray(v)) {
      this.v(`${where}: expected Record<string, number>`, o);
      return;
    }
    for (const [k, n] of Object.entries(v)) {
      if (typeof n !== "number") this.v(`${where}: value of "${k}" not a number`, o);
      if (keyCheck) keyCheck(k);
    }
  }
  enumv(v, list, where, o, nullable = false) {
    if (v === null && nullable) return;
    if (!list.includes(v)) this.v(`${where}: value ${JSON.stringify(v)} not in ${list.join("|")}`, o);
  }

  // ------------------------------------------------------------------ messages
  /** ctx: { viewer (seat id or null), lastState, lastStateSeq, lastLogSeq } kept per connection by the caller. */
  message(m, ctx) {
    const t = m && m.t;
    this.counts[t] = (this.counts[t] || 0) + 1;
    switch (t) {
      case "hello":
        this.keys(m, ["t", "protocol", "you"], "hello");
        if (m.protocol !== 1) this.v("hello: protocol is not 1", m);
        this.str(m.you, "hello.you", m, true);
        break;
      case "state":
        this.keys(m, ["t", "seq", "state"], "state msg");
        this.num(m.seq, "state.seq", { seq: m.seq });
        if (ctx.lastStateSeq != null && !(m.seq > ctx.lastStateSeq)) this.v("state.seq does not increase on one connection", { prev: ctx.lastStateSeq, now: m.seq });
        ctx.lastStateSeq = m.seq;
        this.state(m.state, ctx);
        ctx.lastState = m.state;
        break;
      case "prompt":
        this.keys(m, ["t", "prompt"], "prompt msg");
        if (m.prompt !== null) this.prompt(m.prompt, ctx);
        break;
      case "log":
        this.keys(m, ["t", "seq", "text", "seat"], "log", ["t", "seq", "text"]);
        this.num(m.seq, "log.seq", m);
        this.str(m.text, "log.text", m);
        if ("seat" in m) {
          this.str(m.seat, "log.seat", m);
          if (m.seat === null) this.v("log.seat is null (optional field should be absent instead)", m);
        }
        break;
      case "error":
        this.keys(m, ["t", "code", "message", "prompt"], "error", ["t", "code", "message"]);
        this.str(m.code, "error.code", m);
        this.str(m.message, "error.message", m);
        if ("prompt" in m) this.str(m.prompt, "error.prompt", m);
        break;
      case "over":
        this.keys(m, ["t", "winners"], "over");
        if (this.arr(m.winners, "over.winners", m)) {
          for (const w of m.winners) {
            this.str(w, "over.winners[]", m);
            if (ctx.lastState && !ctx.lastState.seats.some((s) => s.id === w)) this.v("over.winners has an id that is not a seat", m);
          }
        }
        break;
      case "presence":
        this.keys(m, ["t", "seat", "act", "at"], "presence");
        this.str(m.seat, "presence.seat", m);
        this.num(m.at, "presence.at", m);
        break;
      // Hidden steps, manual mode, liveness and the social channel (protocol.md, 2026-12-16 and 2026-12-23).
      case "flow":
        this.keys(m, ["t", "hold"], "flow");
        this.bool(m.hold, "flow.hold", m);
        break;
      case "manual":
        this.keys(m, ["t", "id", "status", "message"], "manual", ["t", "id", "status"]);
        this.str(m.id, "manual.id", m);
        this.enumv(m.status, MANUAL_STATUS, "manual.status", m);
        if ("message" in m) this.str(m.message, "manual.message", m);
        break;
      case "beat":
        this.keys(m, ["t"], "beat");
        break;
      case "nudged":
        this.keys(m, ["t", "by", "awayInMs"], "nudged");
        this.str(m.by, "nudged.by", m);
        this.num(m.awayInMs, "nudged.awayInMs", m);
        break;
      case "chat":
        this.keys(m, ["t", "id", "from", "name", "text", "at", "spectator"], "chat", ["t", "id", "from", "name", "text", "at"]);
        this.num(m.id, "chat.id", m);
        this.str(m.from, "chat.from", m, true);
        this.str(m.name, "chat.name", m);
        this.str(m.text, "chat.text", m);
        this.num(m.at, "chat.at", m);
        break;
      case "chatRefused":
        this.keys(m, ["t", "reason", "waitMs"], "chatRefused", ["t", "reason"]);
        this.enumv(m.reason, ["slow", "long", "empty"], "chatRefused.reason", m);
        break;
      case "spectators":
        this.keys(m, ["t", "names"], "spectators");
        this.arr(m.names, "spectators.names", m);
        break;
      case "rematch":
        this.keys(m, ["t", "status", "votes", "needed", "room", "message"], "rematch", ["t", "status", "votes", "needed"]);
        this.enumv(m.status, ["idle", "open", "starting", "ready", "failed"], "rematch.status", m);
        break;
      default:
        this.v(`unknown message type ${JSON.stringify(t)}`, m);
    }
  }

  state(s, ctx) {
    const W = "TableState";
    const stateFields = ["stage", "turn", "phase", "step", "activeSeat", "prioritySeat", "seats", "stack", "combat"];
    // dayNight is optional (added in stage 1, still v1): "day", "night" or null.
    if (!this.keys(s, [...stateFields, "dayNight", "startingSeat", "manual"], W, stateFields)) return;
    if (s.manual !== undefined && this.keys(s.manual, ["level", "ask"], `${W}.manual`)) {
      this.enumv(s.manual.level, MANUAL_LEVELS, `${W}.manual.level`, s.manual);
      this.bool(s.manual.ask, `${W}.manual.ask`, s.manual);
    }
    ctx.manualLevel = s.manual ? s.manual.level : null;
    this.str(s.startingSeat ?? null, `${W}.startingSeat`, {}, true);
    if (s.dayNight !== undefined && s.dayNight !== null && !["day", "night"].includes(s.dayNight)) this.v(`${W}.dayNight: not "day", "night" or null`, { dayNight: s.dayNight });
    this.enumv(s.stage, STAGES, `${W}.stage`, pick(s));
    this.num(s.turn, `${W}.turn`, pick(s));
    this.enumv(s.phase, PHASES, `${W}.phase`, pick(s), true);
    this.str(s.step, `${W}.step`, pick(s), true);
    this.str(s.activeSeat, `${W}.activeSeat`, pick(s), true);
    this.str(s.prioritySeat, `${W}.prioritySeat`, pick(s), true);
    if (s.stage === "pregame") {
      if (s.turn !== 0) this.v(`${W}: pregame with turn != 0`, pick(s));
      if (s.phase !== null || s.step !== null || s.activeSeat !== null) this.v(`${W}: pregame with phase/step/activeSeat not null`, pick(s));
    }
    if (s.stage === "playing" && (s.phase === null || s.step === null || s.activeSeat === null)) this.v(`${W}: playing with null phase/step/activeSeat`, pick(s));
    if (!this.arr(s.seats, `${W}.seats`, pick(s))) return;
    if (s.seats.length < 2) this.v(`${W}.seats has fewer than 2 seats`, pick(s));
    const seatIds = new Set(s.seats.map((x) => x.id));
    if (seatIds.size !== s.seats.length) this.v(`${W}.seats: duplicate seat ids`, s.seats.map((x) => x.id));
    if (s.activeSeat !== null && !seatIds.has(s.activeSeat)) this.v(`${W}.activeSeat is not a seat id`, pick(s));
    if (s.prioritySeat !== null && !seatIds.has(s.prioritySeat)) this.v(`${W}.prioritySeat is not a seat id`, pick(s));
    const objIds = new Set();
    for (const seat of s.seats) this.seat(seat, ctx, seatIds, objIds);
    if (this.arr(s.stack, `${W}.stack`, pick(s))) for (const o of s.stack) this.object(o, "stack", seatIds, objIds);
    if (this.arr(s.combat, `${W}.combat`, pick(s))) {
      for (const c of s.combat) {
        this.keys(c, ["attacker", "defending", "blockers"], "combat[]");
        this.str(c.attacker, "combat[].attacker", c);
        this.str(c.defending, "combat[].defending", c);
        if (c.attacker && !objIds.has(c.attacker)) this.v("combat[].attacker not an object in state", c);
        if (c.defending && !seatIds.has(c.defending) && !objIds.has(c.defending)) this.v("combat[].defending neither a seat nor an object in state", c);
        if (this.arr(c.blockers, "combat[].blockers", c)) for (const b of c.blockers) if (!objIds.has(b)) this.v("combat[].blockers has an id not in state", c);
      }
    }
    // targets refer to objects or seats
    const all = [...s.stack, ...s.seats.flatMap((x) => [...(x.battlefield || []), ...(x.hand || []), ...(x.graveyard || []), ...(x.exile || []), ...(x.command || [])])];
    for (const o of all) {
      for (const t of o.targets || []) if (!seatIds.has(t) && !objIds.has(t)) this.v("GameObject.targets has an id that is neither a seat nor an object in state", { name: o.name, kind: o.kind, targets: o.targets });
      if (o.attachedTo && !objIds.has(o.attachedTo)) this.v("GameObject.attachedTo not an object in state", { name: o.name, attachedTo: o.attachedTo });
    }
    ctx.objIds = objIds;
    ctx.seatIds = seatIds;
  }

  seat(seat, ctx, seatIds, objIds) {
    const W = "Seat";
    const fields = ["id", "name", "userId", "connected", "lost", "life", "counters", "commanderDamage", "manaPool", "handCount", "libraryCount", "hand", "battlefield", "graveyard", "exile", "command", "sleeve", "playmat"];
    // monarch, initiative and designations are optional (added in stage 1, still v1).
    if (!this.keys(seat, [...fields, "monarch", "initiative", "designations", "pregame", "manual"], W, fields)) return;
    if (seat.manual !== undefined && this.arr(seat.manual, `${W}.manual`, { id: seat.id })) {
      for (const k of seat.manual) this.enumv(k, SEAT_MANUAL, `${W}.manual[]`, { id: seat.id, manual: seat.manual });
      if (ctx.manualLevel === "strict" || ctx.manualLevel === null) this.v(`${W}.manual sent on a strict table or one without manual mode`, { id: seat.id, level: ctx.manualLevel });
    }
    if (seat.pregame !== undefined && seat.pregame !== null) {
      if (this.keys(seat.pregame, ["state", "mulligans"], `${W}.pregame`)) {
        this.enumv(seat.pregame.state, ["deciding", "bottom", "kept"], `${W}.pregame.state`, seat.pregame);
        this.num(seat.pregame.mulligans, `${W}.pregame.mulligans`, seat.pregame);
      }
    }
    const short = { id: seat.id, name: seat.name };
    for (const k of ["monarch", "initiative"]) if (seat[k] !== undefined) this.bool(seat[k], `${W}.${k}`, short);
    if (seat.designations !== undefined && this.arr(seat.designations, `${W}.designations`, short)) for (const d of seat.designations) this.str(d, `${W}.designations[]`, short);
    this.str(seat.id, `${W}.id`, short);
    if (typeof seat.id === "string" && !/^\d+$/.test(seat.id)) this.v(`${W}.id is not a lobby seat number`, short);
    this.str(seat.name, `${W}.name`, short);
    this.str(seat.userId, `${W}.userId`, short, true);
    this.bool(seat.connected, `${W}.connected`, short);
    this.bool(seat.lost, `${W}.lost`, short);
    this.num(seat.life, `${W}.life`, short);
    this.record(seat.counters, `${W}.counters`, short);
    this.record(seat.commanderDamage, `${W}.commanderDamage`, short, (k) => {
      const i = k.indexOf(":");
      if (i < 0 || !seatIds.has(k.slice(0, i)) || k.length === i + 1) this.v(`${W}.commanderDamage key not "<owner SeatId>:<name>"`, { key: k, seat: seat.id });
    });
    if (this.keys(seat.manaPool, COLORS, `${W}.manaPool`)) for (const c of COLORS) this.num(seat.manaPool[c], `${W}.manaPool.${c}`, seat.manaPool);
    this.num(seat.handCount, `${W}.handCount`, short);
    this.num(seat.libraryCount, `${W}.libraryCount`, short);
    const mine = ctx.viewer != null && seat.id === ctx.viewer;
    if (mine && seat.hand === null) this.v(`${W}.hand is null for the viewer's own seat`, short);
    if (!mine && seat.hand !== null) this.v(`${W}.hand is visible for another seat (should be null)`, { ...short, viewer: ctx.viewer, hand: (seat.hand || []).map((o) => o.name) });
    if (seat.hand !== null && this.arr(seat.hand, `${W}.hand`, short)) {
      if (seat.hand.length !== seat.handCount) this.v(`${W}.handCount differs from hand length`, { ...short, handCount: seat.handCount, hand: seat.hand.length });
      for (const o of seat.hand) this.object(o, "hand", seatIds, objIds);
    }
    for (const z of ["battlefield", "graveyard", "exile", "command"]) if (this.arr(seat[z], `${W}.${z}`, short)) for (const o of seat[z]) this.object(o, z, seatIds, objIds);
    this.str(seat.sleeve, `${W}.sleeve`, short, true);
    this.str(seat.playmat, `${W}.playmat`, short, true);
  }

  object(o, zone, seatIds, objIds) {
    const W = "GameObject";
    const fields = ["id", "name", "faceDown", "kind", "typeLine", "manaCost", "rulesText", "power", "toughness", "loyalty", "owner", "controller", "tapped", "summoningSick", "counters", "damage", "attachedTo", "targets", "isCommander", "image", "canAct"];
    // basePower and baseToughness are optional (added 2026-12-15, still v1): absent, null or a whole number as text.
    // actions and otherFace are optional too (added in stage 1, still v1); source on stack abilities (2026-12-16).
    if (!this.keys(o, [...fields, "basePower", "baseToughness", "actions", "otherFace", "source", "manual"], W, fields)) return;
    if (o.manual !== undefined && this.arr(o.manual, `${W}.manual`, { id: o.id, name: o.name })) {
      for (const k of o.manual) this.enumv(k, OBJECT_MANUAL, `${W}.manual[]`, { id: o.id, name: o.name, manual: o.manual });
      if (zone === "stack") this.v(`${W}.manual on a stack object`, { id: o.id, name: o.name, manual: o.manual });
    }
    const short = { zone, id: o.id, name: o.name, kind: o.kind, owner: o.owner, controller: o.controller };
    if (typeof o.rulesText === "string" && o.rulesText.includes("{this}")) this.v(`${W}: rulesText still says {this}`, { ...short, rulesText: o.rulesText.slice(0, 80) });
    if (o.source !== undefined && o.source !== null && typeof o.source !== "string") this.v(`${W}.source: not an id`, short);
    for (const k of ["basePower", "baseToughness"]) {
      if (o[k] === undefined || o[k] === null) continue;
      if (typeof o[k] !== "string" || !/^-?\d+$/.test(o[k])) this.v(`${W}.${k}: expected a whole number as text or null`, { ...short, [k]: o[k] });
      else if (o.power === null || o.toughness === null) this.v(`${W}.${k} set on an object with no power and toughness`, { ...short, [k]: o[k] });
    }
    this.str(o.id, `${W}.id`, short);
    if (objIds) {
      if (objIds.has(o.id)) this.v(`${W}.id appears twice in one state`, short);
      objIds.add(o.id);
    }
    this.str(o.name, `${W}.name`, short);
    this.bool(o.faceDown, `${W}.faceDown`, short);
    this.enumv(o.kind, KINDS, `${W}.kind`, short);
    this.str(o.typeLine, `${W}.typeLine`, short);
    this.str(o.manaCost, `${W}.manaCost`, short);
    if (typeof o.manaCost === "string" && o.manaCost !== "" && !/^(\{[^{}]+\})+$/.test(o.manaCost)) this.v(`${W}.manaCost not in "{2}{W}" form`, { ...short, manaCost: o.manaCost });
    this.str(o.rulesText, `${W}.rulesText`, short);
    this.str(o.power, `${W}.power`, short, true);
    this.str(o.toughness, `${W}.toughness`, short, true);
    this.str(o.loyalty, `${W}.loyalty`, short, true);
    this.str(o.owner, `${W}.owner`, short);
    this.str(o.controller, `${W}.controller`, short);
    if (seatIds && o.owner != null && !seatIds.has(o.owner)) this.v(`${W}.owner is not a seat id`, short);
    if (seatIds && o.controller != null && !seatIds.has(o.controller)) this.v(`${W}.controller is not a seat id`, short);
    this.bool(o.tapped, `${W}.tapped`, short);
    this.bool(o.summoningSick, `${W}.summoningSick`, short);
    this.record(o.counters, `${W}.counters`, short);
    this.num(o.damage, `${W}.damage`, short);
    this.str(o.attachedTo, `${W}.attachedTo`, short, true);
    this.arr(o.targets, `${W}.targets`, short);
    this.bool(o.isCommander, `${W}.isCommander`, short);
    this.bool(o.canAct, `${W}.canAct`, short);
    if (o.actions !== undefined && this.arr(o.actions, `${W}.actions`, short)) {
      if (!o.canAct) this.v(`${W}.actions on an object that cannot act`, short);
      for (const a of o.actions) if (this.keys(a, ["key", "label"], `${W}.actions[]`)) { this.str(a.key, `${W}.actions[].key`, short); this.str(a.label, `${W}.actions[].label`, short); }
    }
    if (o.otherFace !== undefined) {
      const ff = ["name", "typeLine", "manaCost", "rulesText"];
      if (this.keys(o.otherFace, [...ff, "power", "toughness", "loyalty"], `${W}.otherFace`, ff)) for (const k of ff) this.str(o.otherFace[k], `${W}.otherFace.${k}`, short);
      if (o.faceDown || o.name === "") this.v(`${W}.otherFace on a hidden object`, short);
    }
    if (o.image !== null) {
      const imageFields = ["setCode", "collectorNumber", "normal", "artCrop", "back"];
      if (o.image && o.image.face !== undefined && !["front", "back"].includes(o.image.face)) this.v(`CardImage.face: not "front" or "back"`, short);
      if (this.keys(o.image, [...imageFields, "face"], "CardImage", imageFields)) {
        this.str(o.image.setCode, "CardImage.setCode", short);
        this.str(o.image.collectorNumber, "CardImage.collectorNumber", short);
        this.str(o.image.normal, "CardImage.normal", short);
        this.str(o.image.artCrop, "CardImage.artCrop", short, true);
        this.str(o.image.back, "CardImage.back", short, true);
      }
    }
    if (o.name === "" && o.image !== null) this.v(`${W}: hidden object (name "") carries an image`, short);
    if (o.kind === "card" && o.name !== "" && o.image === null && zone !== "stack") this.v(`${W}: visible card without image`, short);
    // A face-down spell is blank for everyone but its controller ("Face down" in protocol.md).
    if (o.kind === "spell" && o.image === null && o.name !== "") this.v(`${W}: spell on the stack without image`, short);
    if (zone !== "battlefield" && (o.tapped || o.damage)) this.v(`${W}: tapped/damage set outside the battlefield`, short);
  }

  prompt(p, ctx) {
    if (JSON.stringify([p.text, p.options || null]).includes("{this}")) this.v("Prompt: text still says {this}", { text: p.text });
    const W = "Prompt";
    const base = ["id", "text", "source", "cancellable", "kind"];
    const extra = {
      priority: ["canPass", "passUntil", "canRespond", "held", "flow"],
      yesNo: ["yes", "no", "purpose"],
      pick: ["min", "max", "objects", "seats", "optional", "shown", "purpose"],
      choice: ["options", "min", "max", "repeats", "suggested"],
      number: ["min", "max"],
      mana: ["cost", "payable", "pool", "special"],
      attackers: ["canAttack", "defenders"],
      blockers: ["canBlock", "attackers"],
      order: ["objects", "shown"],
      piles: ["piles", "shown"],
      distribute: ["total", "among", "min", "totalMin", "limits"],
      mulligan: ["handSize", "mulligans", "bottomIfKept", "nextFree", "hand"],
    };
    if (p === null || typeof p !== "object") return this.v(`${W}: not an object`, p);
    this.enumv(p.kind, PROMPT_KINDS, `${W}.kind`, p);
    if (!PROMPT_KINDS.includes(p.kind)) return;
    this.promptSamples[p.kind] = this.promptSamples[p.kind] || JSON.stringify(p).slice(0, 600);
    const K = `${W}(${p.kind})`;
    // Optional extras (added in stage 1, still v1): priority canRespond and held, mulligan mulligans and bottom,
    // choice repeats (a mode that may be chosen more than once).
    const optional = { priority: ["canRespond", "held", "flow"], mulligan: ["mulligans", "bottomIfKept", "nextFree", "hand"], pick: ["purpose"], choice: ["repeats", "suggested"], mana: ["special"],
      yesNo: ["purpose"], distribute: ["totalMin", "limits"] }[p.kind] || [];
    if (p.kind === "yesNo" && p.purpose !== undefined && p.purpose !== "manualApproval") this.v(`${K}.purpose: unknown value`, p);
    // Hidden steps: the bridge under test always says why a seat is asked.
    if (p.kind === "priority") {
      if (p.flow === undefined) this.v(`${K}.flow missing (the adapter decides when a seat is asked and says why)`, p);
      else this.enumv(p.flow, FLOWS, `${K}.flow`, p);
    }
    if (p.kind === "choice" && p.suggested !== undefined && this.arr(p.suggested, `${K}.suggested`, p)) {
      if (p.suggested.length === 0 || p.suggested.length > 8) this.v(`${K}.suggested: none or more than 8 keys`, { suggested: p.suggested });
      if ((p.options || []).length < 16) this.v(`${K}.suggested on a choice with fewer than 16 options`, { options: (p.options || []).length });
      for (const k of p.suggested) if (!(p.options || []).some((o) => o.key === k)) this.v(`${K}.suggested has a key that is no option`, { key: k });
    }
    if (p.kind === "distribute") {
      if (p.totalMin !== undefined) {
        this.num(p.totalMin, `${K}.totalMin`, p);
        if (p.totalMin > p.total) this.v(`${K}: totalMin above total`, p);
      }
      if (p.limits !== undefined && this.arr(p.limits, `${K}.limits`, p)) {
        if (p.limits.length !== (p.among || []).length) this.v(`${K}.limits: not one row per entry of among`, p);
        for (const row of p.limits) {
          if (!this.keys(row, ["min", "max", "start"], `${K}.limits[]`)) continue;
          for (const k of ["min", "max", "start"]) this.num(row[k], `${K}.limits[].${k}`, p);
          if (row.min > row.max || row.start < row.min || row.start > row.max) this.v(`${K}.limits[]: min, start, max out of order`, row);
        }
      }
    }
    if (p.kind === "pick" && p.purpose !== undefined && p.purpose !== "mulliganBottom" && p.purpose !== "openingHand") this.v(`${K}.purpose: unknown value`, p);
    this.keys(p, [...base, ...extra[p.kind]], K, [...base, ...extra[p.kind].filter((k) => !optional.includes(k))]);
    if (p.kind === "priority" && p.canRespond !== undefined) this.bool(p.canRespond, `${K}.canRespond`, p);
    if (p.kind === "priority" && p.held !== undefined) this.bool(p.held, `${K}.held`, p);
    if (p.kind === "choice" && p.repeats !== undefined) this.bool(p.repeats, `${K}.repeats`, p);
    this.str(p.id, `${K}.id`, p);
    this.str(p.text, `${K}.text`, p);
    this.str(p.source, `${K}.source`, p, true);
    this.bool(p.cancellable, `${K}.cancellable`, p);
    const st = ctx.lastState;
    const objIds = ctx.objIds || new Set();
    const seatIds = ctx.seatIds || new Set();
    const shownIds = new Set();
    if ("shown" in p && this.arr(p.shown, `${K}.shown`, p)) {
      for (const o of p.shown) {
        this.object(o, "shown", seatIds, null);
        shownIds.add(o.id);
        if (objIds.has(o.id)) this.v(`${K}.shown contains an object that is in a visible zone`, { id: o.id, name: o.name });
      }
    }
    const known = (id) => objIds.has(id) || shownIds.has(id);
    const objList = (list, where) => {
      if (!this.arr(list, where, p)) return;
      for (const id of list) {
        this.str(id, `${where}[]`, p);
        if (!known(id)) this.v(`${where} has an id not in state or shown`, { id, prompt: p.id, text: p.text, kind: p.kind });
      }
    };
    const anyList = (list, where) => {
      if (!this.arr(list, where, p)) return;
      for (const id of list) {
        this.str(id, `${where}[]`, p);
        if (!known(id) && !seatIds.has(id)) this.v(`${where} has an id that is neither a seat nor an object in state/shown`, { id, prompt: p.id, text: p.text });
      }
    };
    const seatList = (list, where) => {
      if (!this.arr(list, where, p)) return;
      for (const id of list) if (!seatIds.has(id)) this.v(`${where} has an id that is not a seat`, { id, text: p.text });
    };
    if (p.source != null && !known(p.source)) this.v(`${K}.source is not an object in state or shown`, { source: p.source, text: p.text });
    switch (p.kind) {
      case "priority":
        if (p.canPass !== true) this.v(`${K}.canPass is not true`, p);
        if (this.arr(p.passUntil, `${K}.passUntil`, p)) for (const u of p.passUntil) this.enumv(u, PASS_UNTIL, `${K}.passUntil[]`, p);
        break;
      case "yesNo":
        this.str(p.yes, `${K}.yes`, p);
        this.str(p.no, `${K}.no`, p);
        break;
      case "pick":
        this.num(p.min, `${K}.min`, p);
        this.num(p.max, `${K}.max`, p);
        if (p.min > p.max) this.v(`${K}: min > max`, p);
        this.bool(p.optional, `${K}.optional`, p);
        objList(p.objects, `${K}.objects`);
        seatList(p.seats, `${K}.seats`);
        if ((p.objects || []).length + (p.seats || []).length === 0) this.v(`${K}: no candidates`, p);
        if (p.optional && p.min > 0) this.v(`${K}: optional but min > 0`, p);
        break;
      case "choice":
        if (this.arr(p.options, `${K}.options`, p)) {
          for (const o of p.options) {
            this.keys(o, ["key", "label"], `${K}.options[]`);
            this.str(o.key, `${K}.options[].key`, p);
            this.str(o.label, `${K}.options[].label`, p);
          }
          if (p.options.length === 0) this.v(`${K}: no options`, p);
        }
        this.num(p.min, `${K}.min`, p);
        this.num(p.max, `${K}.max`, p);
        if (p.min > p.max) this.v(`${K}: min > max`, p);
        if (!p.repeats && Array.isArray(p.options) && p.max > p.options.length) this.v(`${K}: max above the options without repeats`, p);
        break;
      case "number":
        this.num(p.min, `${K}.min`, p);
        this.num(p.max, `${K}.max`, p);
        if (p.min > p.max) this.v(`${K}: min > max`, p);
        break;
      case "mana":
        this.str(p.cost, `${K}.cost`, p);
        if (typeof p.cost === "string" && !/^(\{[^{}]+\})*$/.test(p.cost)) this.v(`${K}.cost not in "{2}{W}" form`, { cost: p.cost, text: p.text });
        objList(p.payable, `${K}.payable`);
        if (this.arr(p.pool, `${K}.pool`, p)) for (const c of p.pool) this.enumv(c, COLORS, `${K}.pool[]`, p);
        break;
      case "attackers":
        objList(p.canAttack, `${K}.canAttack`);
        anyList(p.defenders, `${K}.defenders`);
        if (ctx.viewer != null && (p.defenders || []).includes(ctx.viewer)) this.v(`${K}.defenders includes the attacker's own seat`, p);
        break;
      case "blockers":
        objList(p.canBlock, `${K}.canBlock`);
        objList(p.attackers, `${K}.attackers`);
        break;
      case "order":
        objList(p.objects, `${K}.objects`);
        break;
      case "piles":
        if (this.arr(p.piles, `${K}.piles`, p)) {
          if (p.piles.length !== 2) this.v(`${K}: not two piles`, p);
          p.piles.forEach((pile, i) => objList(pile, `${K}.piles[${i}]`));
        }
        break;
      case "distribute":
        this.num(p.total, `${K}.total`, p);
        this.num(p.min, `${K}.min`, p);
        anyList(p.among, `${K}.among`);
        break;
      case "mulligan":
        this.num(p.handSize, `${K}.handSize`, p);
        break;
    }
    void st;
  }
}

function pick(s) {
  return { stage: s.stage, turn: s.turn, phase: s.phase, step: s.step, activeSeat: s.activeSeat, prioritySeat: s.prioritySeat };
}
