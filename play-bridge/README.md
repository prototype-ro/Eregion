# Eregion Play bridge

A small Java service between the browsers at an Eregion Play table and an XMage server (the
rules engine). Browsers speak the JSON protocol in `docs/play/protocol.md` over one WebSocket
each; the bridge holds one XMage client session per seat and translates both ways.

- `GET /health`: JSON, 200 when the XMage server can be reached, 503 when not.
- `WS /ws?ticket=<token>`: one browser, one seat. The ticket is the HS256 token the Eregion
  API hands out (`POST /api/play/lobbies/{code}/ticket`). A ticket opens one connection; a
  reconnect needs a fresh one.
- On the first valid ticket for a lobby the bridge reads the lobby and its decks from the
  Eregion API, logs every seat into XMage, opens the table, submits the decks and starts the
  match. A seat with no browser simply waits at its prompts.
- When the game ends the bridge reports the winners to the API and logs the sessions out. A
  table nobody touches for `BRIDGE_IDLE_MINUTES` is closed.

XMage is MIT licensed; its licence is kept here as `XMAGE-LICENSE.txt`. The bridge does not
contain or change XMage: it loads XMage's own jars from the server's `lib` folder at run time.

## Needs

- Java 25.
- A running XMage server, version 1.4.63, and its `lib` folder readable from this machine.
  On Java 25 the XMage server itself must be started with
  `--add-opens java.base/java.io=ALL-UNNAMED`, or it drops every client connection.
- For real games: the Eregion backend, with the same two secrets set on both sides.

## Build

    ./mvnw package                                  # macOS, Linux
    .\mvnw.cmd package                              # Windows

    ./mvnw "-Dxmage.lib=/path/to/mage-server/lib" package      # when XMage is somewhere else

This runs the unit tests and leaves `target/play-bridge.jar` and its libraries in `target/lib`.
The default XMage lib folder is `~/Developer/xmage-engine/dist/xmage/mage-server/lib`.

## Run

macOS, Linux:

    export XMAGE_LIB="$HOME/Developer/xmage-engine/dist/xmage/mage-server/lib"
    export EREGION_API_URL="https://eregion.example"
    export EREGION_PLAY_TICKET_SECRET="..."
    export EREGION_PLAY_BRIDGE_SECRET="..."
    ./run.sh

Windows PowerShell (the bridge next to the XMage server on the same PC):

    $env:XMAGE_LIB = "C:\xmage\mage-server\lib"
    $env:XMAGE_HOST = "localhost"
    $env:XMAGE_PORT = "17171"
    $env:BRIDGE_PORT = "8787"
    $env:EREGION_API_URL = "https://eregion.example"
    $env:EREGION_PLAY_TICKET_SECRET = "..."
    $env:EREGION_PLAY_BRIDGE_SECRET = "..."
    $env:BRIDGE_ALLOWED_ORIGIN = "https://eregion.example"
    .\run.ps1

If PowerShell refuses to run the script: `powershell -ExecutionPolicy Bypass -File .\run.ps1`.

Both scripts build first when `target/play-bridge.jar` is missing. By hand it is:

    java --add-opens java.base/java.io=ALL-UNNAMED -Djava.awt.headless=true \
      -cp "target/play-bridge.jar:target/lib/*:$XMAGE_LIB/*" io.eregion.play.bridge.Main

(on Windows the class path separator is `;`). The `--add-opens` flag is required on Java 25.
XMage's classes write a `db` folder and `mageserver.log` into the working folder; both are
ignored by git.

## Settings (environment variables)

| Variable | Default | Meaning |
| --- | --- | --- |
| `BRIDGE_PORT` | `8787` | Port for `/ws` and `/health`. |
| `XMAGE_HOST` | `localhost` | XMage server host. |
| `XMAGE_PORT` | `17171` | XMage server port. |
| `XMAGE_LIB` | see above | XMage server `lib` folder (used by the start scripts). |
| `EREGION_API_URL` | `http://localhost:8080` | Base URL of the Eregion backend. |
| `EREGION_PLAY_TICKET_SECRET` | none | Secret the backend signs tickets with. Required unless `--dev`. |
| `EREGION_PLAY_BRIDGE_SECRET` | none | Sent as `X-Eregion-Bridge-Secret` to the backend. |
| `BRIDGE_ALLOWED_ORIGIN` | empty | Comma-separated page origins allowed to connect; empty allows any. |
| `BRIDGE_IDLE_MINUTES` | `30` | A table with no player message for this long is closed. |
| `BRIDGE_STOP_AT_OPPONENT_END_STEP` | `false` | Also ask each player at the end step of other players' turns. |
| `BRIDGE_BIND` | `0.0.0.0` (`127.0.0.1` with `--dev`) | Address to listen on. Dev mode refuses to start on anything but loopback. |
| `BRIDGE_ABSENT_PASS_SECONDS` | `30` | A seat with no browser attached passes priority by itself after this long. |
| `BRIDGE_ABSENT_CONCEDE_SECONDS` | `300` | A seat with no browser attached concedes after this long. |
| `BRIDGE_RESULT_RETRY_MINUTES` | `10` | How long the result of a game is posted again to the backend when the post fails. |
| `BRIDGE_DEV` | `false` | Same as starting with `--dev`. |
| `BRIDGE_DEV_DECKS` | `dev-decks` | Folder with dev-mode lobby and deck files. |

The browser has to reach the bridge: over `wss://` when the site is on https, so put the
bridge behind a TLS proxy or tunnel and keep the secrets out of anything public.

## Dev mode

    ./run.sh --dev

also accepts unsigned connections, for work without the backend:

    ws://localhost:8787/ws?dev=<lobby>:<seat>:<name>&seats=<N>

`seats` (2 to 11, default 2) is read from the first connection of a lobby. Decks come from
`BRIDGE_DEV_DECKS`: `<lobby>.json` (a whole `{ lobby, decks }` answer as in
`docs/play/lobby-api.md`), else `deck-<seat>.json` or `deck.json` (one `DeckExport`), else a
built-in mono-green Commander deck whose Forests include two copies with their own art, a
sleeve and a playmat per seat. Never run dev mode where strangers can reach the port.

## Checks

    ./mvnw test      # unit tests: texts, tickets, images per copy, deck resolving, sequencing
    ./check.sh       # end to end; needs the XMage server running

`check.sh` starts the bridge in dev mode on port 8799 (`CHECK_PORT`) and plays a 3-seat, a
2-seat and a 6-seat game with scripted WebSocket clients: lands, casting, mana payment,
attacks, blocks, reconnect, presence, concede, and it checks that every card keeps the image
of its own deck entry in every player's view. It prints the prompt kinds it saw.

## How it maps

- Seat ids are the lobby seat numbers as strings. Object ids are XMage's ids.
- One whole protocol answer (attackers, blockers, a multi-pick, an order) is fed to XMage one
  click at a time; if XMage refuses a step the player gets an `error` and the prompt again.
- Each card object gets the image of one deck entry the first time anybody sees it and keeps
  it for the game, so two copies of a card with different art stay different.
- Presence messages are relayed to the room with the sender's seat and the bridge's clock, at
  most 8 a second per seat; the engine never sees them.
