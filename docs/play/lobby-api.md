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
}
```

| Method | Path | Body | Notes |
|---|---|---|---|
| POST | `/lobbies` | `{ name, format, maxSeats }` | caller becomes host and takes seat 0 |
| GET | `/lobbies` | | the caller's open lobbies |
| GET | `/lobbies/{code}` | | anyone signed in with the code may read |
| POST | `/lobbies/{code}/join` | | 409 when full or started |
| POST | `/lobbies/{code}/leave` | | host leaving before the start closes the lobby; after the start the host only loses their seat |
| PUT | `/lobbies/{code}/seat` | `{ deckId?, ready? }` | own seat; deck must be the caller's; changing deck clears ready |
| POST | `/lobbies/{code}/kick` | `{ userId }` | host only |
| POST | `/lobbies/{code}/start` | `{ engine, room }` | host only; needs 2+ seats, all ready |
| GET | `/lobbies/{code}/decks` | | only after start, only for seated players: every seat's deck export |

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
  the trash, with cards in main or commander, and a commander lobby needs a commander;
  ready without a deck is 400.
- Start: 403 for non-hosts; 409 with a readable reason when someone is not ready or a deck
  became unusable. Each deck is fixed at the version the start checked (a save during the start cannot reach the
  game unchecked); later edits do not
  reach the game.
- Seat numbers stay put while seated; a freed seat goes to the next joiner, so gaps happen.
- `/decks`: 409 before the start, 403 for anyone not seated. Cards ordered commander first, then
  name, then copy; set codes lowercase; for custom art `artCrop` is the custom image URL.
- Limits: 10 non-closed lobbies per player; 60 lobby changes a minute; 20 unknown codes a
  minute (then 429). Codes are case-sensitive.
- Open and started lobbies with no change for 12 hours are closed.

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
- `GET /bridge/lobbies/{code}`: `{ lobby: Lobby, decks: DeckExport[] }`, `you` false. 409 before
  start or once closed. `POST /bridge/lobbies/{code}/finished` `{ winners: number[] }` (seat
  numbers, empty = draw): closes the lobby, sets `Lobby.result = { winners, finishedAt }`;
  winners must be seats the game started with, including players who left since (any other
  seat is 400 `Seat N was not in this game`);
  repeating the same result is a no-op 200, a different one 409.
- Both bridge paths need header `X-Eregion-Bridge-Secret` = `EREGION_PLAY_BRIDGE_SECRET` and
  answer an empty 404 otherwise; no player login can reach them.
- A ticket's seat is a snapshot: the bridge may re-read the lobby to confirm a seat.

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
