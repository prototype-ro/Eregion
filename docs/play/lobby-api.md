# Eregion Play lobby API, v0

Owned by play-backend; the play-table agent builds against it. All under `/api/play`, signed-in
users only, JSON, errors in the API's standard error format. No WebSocket: the browser polls
`GET /lobbies/{code}` about every 2 seconds while a lobby is open (the site's proxy and host do
not carry socket upgrades).

```ts
interface Lobby {
  code: string;               // invite code, 8 chars, unguessable; the link is /play/l/{code}
  name: string;
  format: "commander" | "freeform";
  maxSeats: number;           // 2 to 8, chosen by the host
  status: "open" | "started" | "closed";
  hostUserId: string;
  createdAt: string;
  startedAt: string | null;
  version: number;            // increases on every change; lets the poller skip re-rendering
  seats: LobbySeat[];         // one per joined player, in seat order
  game: { engine: string; room: string } | null;   // set on start; opaque to the backend
  ruleLevel: "strict" | "relaxed" | "free";         // manual actions, see "Rule level" below
}

interface LobbySeat {
  seat: number;               // 0-based
  userId: string;
  displayName: string;
  deckId: string | null;
  deckName: string | null;
  commanders: { name: string; imageArtCrop: string | null }[];
  ready: boolean;
  you: boolean;
  sleeve: string | null;      // resolved for the chosen deck, shown in the lobby too
  playmat: string | null;
  deckPlayable: boolean | null;   // null while the seat has no deck
  deckProblems: DeckProblem[];    // why not; empty when playable or no deck
}

interface DeckProblem {
  code: string;               // see "Decks the table cannot play"
  count: number | null;
  limit: number | null;
  cards: string[];            // at most 4 names
}
```

| Method | Path | Body | Notes |
|---|---|---|---|
| POST | `/lobbies` | `{ name, format, maxSeats, ruleLevel? }` | caller becomes host and takes seat 0; ruleLevel defaults to relaxed |
| GET | `/lobbies` | | the caller's open lobbies |
| GET | `/lobbies/{code}` | | anyone signed in with the code may read |
| POST | `/lobbies/{code}/join` | | 409 when full or started |
| POST | `/lobbies/{code}/leave` | | host leaving before the start closes the lobby; after the start the host only loses their seat |
| PUT | `/lobbies/{code}/seat` | `{ deckId?, ready? }` | own seat; deck must be the caller's; changing deck clears ready; ready is 400 while the deck is not playable |
| POST | `/lobbies/{code}/kick` | `{ userId }` | host only |
| PUT | `/lobbies/{code}/rules` | `{ ruleLevel }` | host only, open lobbies only; moves `version` on when it changes |
| POST | `/lobbies/{code}/start` | `{ engine, room }` | host only; needs 2+ seats, every deck playable, all ready |
| GET | `/lobbies/{code}/decks` | | only after start, only for seated players: the caller's own deck export, never another seat's |

```ts
interface DeckExport {
  seat: number;
  deckId: string;
  deckName: string;
  sleeve: string | null;        // image URL, 5:7; from the deck, else the player's default, else null
  playmat: string | null;       // image URL, 12:7 landscape; same fallback
  cards: {
    name: string;
    setCode: string;            // real printing's set, also when custom art is used
    collectorNumber: string;
    quantity: number;
    board: "commander" | "main";
    image: { normal: string; artCrop: string | null; back: string | null; custom: boolean };
  }[];
}
```

Custom art: tablemates must be able to load a seated player's custom art while the lobby is
open or started (today the image endpoint serves only the owner or published decks).
Open lobbies with no change for 12 hours are closed.

## Behaviour as built (2026-12-14, accepted)

- Every POST and PUT returns the updated `Lobby`; create returns 201.
- `GET /lobbies` returns the caller's open and started lobbies, so a reload finds a game in progress.
- Join: 409 when full, started or closed; joining twice is a no-op 200; a kicked player gets 403.
- Kick: 409 after the start, 400 on yourself, 404 when the user is not seated.
- Leave: after the start the player loses the seat (deck leaves the export, art is no longer
  shared); leaving when not seated or when closed is a no-op 200. This includes the host: the
  lobby stays started for the others, and the seat stays in the game's roster, so the bridge may
  still name it among the winners.
- `PUT seat`: a missing or null `deckId` means no change (a deck cannot be cleared); `ready` sent
  together with a new deck wins over the reset; the deck must be the caller's, saved, not in
  the trash, with cards in main or commander (else 404 or 400); a deck that only breaks the
  format's rules is accepted and its seat says why (see below); ready without a deck is 400.
- Start: 403 for non-hosts; 409 with a readable reason when a deck cannot be played or someone
  is not ready (decks are named first). Each deck is fixed at the version the start checked (a save during the start cannot reach the
  game unchecked); later edits do not
  reach the game.
- Seat numbers stay put while seated; a freed seat goes to the next joiner, so gaps happen.
- `/decks`: 409 before the start, 403 for anyone not seated. Cards ordered commander first, then
  name, then copy; set codes lowercase; for custom art `artCrop` is the custom image URL.
- `/decks` answers with the caller's own seat only (changed 2026-12-23, security): still a
  `DeckExport[]`, with one entry, or none when that seat has no deck. A tablemate's cards, deck
  id, deck name and custom art ids are never sent to a browser: they are hidden until played, and
  the table learns them from the bridge as they are played. What is public about the other seats
  (deck name, commanders, sleeve, playmat) is on `Lobby.seats`. Every seat's export goes only to
  the bridge, through `GET /bridge/lobbies/{code}`.
- Limits: 10 non-closed lobbies per player; 60 lobby changes a minute; 20 unknown codes a
  minute (then 429). Codes are case-sensitive.
- Open and started lobbies with no change for 12 hours are closed.

## Decks the table cannot play (2026-12-15)

The engine refuses an illegal deck only while the game is being set up (`deck_refused`), so the
lobby holds every chosen deck to its format first, with the same Commander rules the deck page
shows (`DeckLegality`).

- `deckPlayable` and `deckProblems` are on every seat of every `Lobby` answer. While the lobby
  is open they are worked out on each read from the deck's latest saved version, so a deck fixed
  (or broken) in another tab shows on the next poll **without `version` moving**: a poller that
  skips unchanged versions must compare these two fields as well. Once started or closed they
  are `true` and `[]` for every seat with a deck (the start checked the versions it pinned).
- Any format: `gone` (no longer the player's), `trashed`, `unsaved`, `empty`. A deck has at
  most one of these and is then not looked at further. Choosing such a deck is refused, so they
  show only when the deck changed after it was chosen.
- `commander` lobbies also: `size` (`count` cards in commander and main, `limit` 100),
  `no_commander`, `too_many_commanders` (`count`, `limit` 2), `commander_pair` (`cards`: the two),
  `not_a_commander`, `copies` (more than one copy), `copies_limited` (more than the card's own
  limit), `color_identity`, `banned`, `not_legal`. For the codes about named cards `count` is
  how many cards there are and `cards` names the first 4, sorted. Unused fields are null or `[]`.
- `freeform` lobbies have no further rules: any saved deck with cards is playable.
- Choosing a deck that breaks the format's rules is allowed (200), so the seat can say why.
  Saying ready with it is 400 `This deck is not legal in Commander: 29 cards over 100`; a seat
  that was ready before its deck was edited stays ready and shows the problem.
- Start is 409 while any chosen deck is not playable, checked before readiness, naming every
  such seat by player: `Anna's deck is not legal in Commander: 29 cards over 100. Bert's deck is
  in the trash`. The message is English for logs and fallback; clients word the reason from
  `deckProblems` and their copy file (`lobby.deck.problem.*`).
- New codes may be added; a client shows a general line for one it does not know.

## Table look: sleeves and playmats (v0, to build)

Each player keeps a small library of their own images of two kinds, `sleeve` (card back, 5:7
portrait) and `playmat` (12:7 landscape). A deck may choose one of each; the account may set a
default of each; resolution is deck, then account default, then none.

| Method | Path | Body | Notes |
|---|---|---|---|
| GET | `/api/play/looks` | | the caller's images: `{ id, kind, label, image, createdAt }[]` and `{ defaultSleeveId, defaultPlaymatId }` |
| POST | `/api/play/looks` | multipart: `kind`, `label`, `file` | same upload rules, size limits, formats and storage as custom card art |
| DELETE | `/api/play/looks/{id}` | | decks and defaults that used it fall back |
| PUT | `/api/play/looks/defaults` | `{ sleeveId?, playmatId? }` | null clears |
| PUT | `/api/decks/{deckId}/look` | `{ sleeveId?, playmatId? }` | own deck, own images; null clears |
| GET | `/api/play/looks/{id}/image` | | owner always; tablemates while seated together in an open or started lobby where it is the owner's resolved look |

## Bridge and ticket, as built (2026-12-14)

- `POST /lobbies/{code}/ticket` (seated player, started lobby): `{ ticket, expiresAt }`. HS256
  with `EREGION_PLAY_TICKET_SECRET`; claims iss "eregion", aud "eregion-play-bridge", sub (user
  id), lobby, seat, name, jti, iat, exp = iat + 60 s. 403 not seated, 409 before start or once
  closed, 404 unknown code, 503 when the secret is unset.
- `GET /bridge/lobbies/{code}`: `{ lobby: Lobby, decks: DeckExport[], gameBegunAt }`, `you`
  false. `gameBegunAt` is an ISO 8601 UTC string, or null until the bridge reported the start
  (below). 409 before start or once closed.
- `POST /bridge/lobbies/{code}/begun` (bridge only, body ignored): the match started. 204. The
  first call stamps `gameBegunAt`, later calls keep that time. 404 unknown code, 409 before the
  start or once closed. It does not bump `Lobby.version`. After a restart the bridge answers
  `game_lost` for a stamped lobby instead of dealing again. A rematch is a new lobby, so its
  `gameBegunAt` starts null. `POST /bridge/lobbies/{code}/finished` `{ winners: number[] }` (seat
  numbers, empty = draw): closes the lobby, sets `Lobby.result = { winners, finishedAt }`;
  winners must be seats the game started with, including players who left since (any other
  seat is 400 `Seat N was not in this game`);
  repeating the same result is a no-op 200, a different one 409.
- All these bridge paths need header `X-Eregion-Bridge-Secret` = `EREGION_PLAY_BRIDGE_SECRET` and
  answer an empty 404 otherwise; no player login can reach them.
- A ticket's seat is a snapshot: the bridge may re-read the lobby to confirm a seat.

## Bridge address, as built (2026-12-15)

The bridge runs on the owner's PC behind a Cloudflare quick tunnel whose
`https://<random>.trycloudflare.com` address changes on every restart, so the bridge tells the API
where it is and the API hands that out with every ticket. The site needs no rebuild.

- `PUT /bridge/address` `{ url }` (bridge secret only, like the other bridge paths; empty 404
  without it): `url` is `https://<host>` with no path (a trailing `/` is fine), no query, no user.
  The host must be one label before `.trycloudflare.com`, or exactly one of the comma-separated
  hosts in `EREGION_PLAY_BRIDGE_HOSTS` (for a fixed domain later); anything else is 400 and the
  stored address stays. 200 `{ url, socketUrl, announcedAt }` (`socketUrl` is `wss://<host>`).
  Stored in one row (`play_bridge_address`, V28_26), so an API restart keeps it. The bridge
  sends it on start, when the tunnel's address changes, and every 5 minutes as a heartbeat. A
  new address is logged at info.
- The ticket answer gains two fields: `{ ticket, expiresAt, bridgeUrl, bridgeState }`.
  `bridgeState` is `"online"` (announced within `EREGION_PLAY_BRIDGE_STALE_MINUTES`, default 15;
  `bridgeUrl` is its `wss://` address), `"offline"` (announced once, quiet since; `bridgeUrl`
  null) or `"unannounced"` (never; `bridgeUrl` null).
- The browser opens `{bridgeUrl}/ws?ticket=...`; with no `bridgeUrl` and state `unannounced` it
  falls back to the build's `NEXT_PUBLIC_PLAY_BRIDGE_URL`; with state `offline` it does not
  connect and shows "No game server is set up for this table yet." The site's CSP allows
  `wss://*.trycloudflare.com` for this.

## Table look, as built (2026-12-14)

- `GET /api/play/looks`: `{ looks: [{ id, kind, label, image, width, height, createdAt }],
  defaultSleeveId, defaultPlaymatId }`. Aspect ratios are not enforced by the server.
- `GET /api/decks/{deckId}/look` and both PUTs return `{ sleeveId, playmatId }`; a field left out
  is unchanged, null clears, unknown fields are 400. Wrong kind 400, not yours 404.
- Uploads share custom art's rules and its storage budget (100 MB per player together); at most
  40 looks per player (count and bytes hold when uploads arrive at once; the site budget can be
  passed by at most the uploads arriving in the same instant). Big files should go through the browser's WebP step (`lib/artUpload.ts`).
- Resolved live: any change bumps the version of every open or started lobby the player sits in.
- A tablemate can load only the seat's resolved image of each kind, only while seated together.
- Open: a deck cannot choose "none" over an account default; no admin moderation for looks; a
  look changed mid-game reaches the lobby but not a running table.

## Watching and rematch, as built (2026-12-16, social stage 3)

New endpoints in `SocialController` / `SocialService` (the lobby rules are unchanged):

- `POST /api/play/lobbies/{code}/watch`: a spectator's pass to a game in progress, for anyone
  signed in who has the code. Same answer shape as `/ticket` (`ticket`, `expiresAt`, `bridgeUrl`,
  `bridgeState`); the ticket carries `watch: true`, `seat: -1` and the caller's display name.
  404 for an unknown code, 409 before the start or once closed. Rate limited like `/ticket`.
  The browser opens it from `/play/w/{code}`; the lobby page offers "Watch the game" to anyone
  not seated once the game has started.
- `POST /api/play/bridge/lobbies/{code}/rematch` (bridge only): a new lobby with the old one's
  name, format, size and host, the same players in the same seats with the same decks at the
  versions the game played, every seat ready and the game started (`engine` as before, `room` =
  the new code). Answers `{ "code": "..." }`; asked again for the same lobby, the same code
  (kept in memory, so not across an API restart). 409 for a lobby that never started or a seat
  without a deck.

## Rule level, as built (2026-12-16, manual mode)

How far players may act by hand at the table (move a card, tap, counters, life, tokens, set P/T...), chosen by the
host: `strict` (the rules engine only, as before), `relaxed` (allowed; the players whose things an action touches
are asked first) or `free` (no asking). A new lobby is `relaxed` unless the body says otherwise; lobbies made before
the column existed read `strict` (migration `V28_27__play_rule_level.sql`). Anything else is 400 "ruleLevel must be
strict, relaxed or free". The host may change it with `PUT /lobbies/{code}/rules` until the start (403 for anyone
else, 409 once started). It travels to the bridge inside the lobby of `GET /bridge/lobbies/{code}`; the bridge fixes
it for the game, and plays strict whatever it says unless its engine has the manual extension
(`BRIDGE_MANUAL_ENGINE=on`). A rematch made by the social stage keeps the rule level of the lobby it follows.
