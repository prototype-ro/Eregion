# Eregion Play: team and ground rules

Goal: a free, browser-based, rules-enforced Magic table inside Eregion. Any seat count the
engine allows (1v1 up to multiplayer Commander), lobby by link, decks and
custom art taken from Eregion. Draft, chat, voice, friends and cosmetics come later.

## Architecture

```
Table UI (Next 16, React 19, three.js)       frontend/src/app/play, components/play, lib/play
   |  EngineAdapter, messages in docs/play/protocol.md (engine-neutral)
   +-- mock adapter (development)
   +-- XMage adapter: WebSocket to play-bridge/ (Java) -> XMage server 1.4.63 (MIT, ~1 GB memory)
   +-- phase adapter: phase.rs engine (Rust, MIT/Apache) compiled to WASM, runs in the browser,
       peer-to-peer between players
Eregion API (Spring Boot 4)                  backend/ -> decks, auth, lobby, seats, invite links
```

Engine decided 2026-12-14: XMage, hosted on the owner's Windows PC (32 GB), reached through a
tunnel. Evidence: it knows every card in the owner's decks and plays them by full rules, seats
up to 11 humans, keeps hidden cards on the server, and reconnects. phase.rs was proved too
(runs in the browser, no server, 3 and 4 human games ran) but 1 to 11 cards per deck play
wrongly, the owner's commander among them, the hosting player can read every hand, and it
stops at 6 seats. It stays a possible second adapter for server-less tables; notes in
~/Developer/phase-engine/EREGION-NOTES.md.

Scope now: humans only. No bots, draft, chat, voice or cosmetics yet. Seat count is variable.

## Roles

| Agent | Owns | Never touches |
|---|---|---|
| lead (main session) | architecture, `docs/play/protocol.md`, integration, merges | |
| play-engine | `play-bridge/` and engine proofs, engine adapters' engine side | frontend/, backend/ |
| play-backend | `backend/` play package: lobby, seats, invite links, deck export, auth ticket for the bridge | frontend/, play-bridge/ |
| play-table | `frontend/src/app/play`, `components/play`, `lib/play` | backend/, play-bridge/ |
| play-qa | tests and end-to-end checks across all three; reports, fixes only test code | product code, unless asked |

## Rules for everyone

1. `docs/play/protocol.md` is the single contract between bridge and browser. Change it only
   through the lead. Code that disagrees with it is wrong.
2. Manafold (playmanafold.com) and other sites are closed products whose terms forbid reverse
   engineering. Do not fetch their bundles, source maps, API or network traffic, and do not copy
   their code, models, art, wording or look. Build from XMage (MIT) and Eregion's own design.
3. Keep XMage's `LICENSE.txt` with anything of theirs that is redistributed. Do not edit the
   XMage server; put behaviour in the bridge.
4. Look and feel come from Eregion's locked design (see `frontend/src/app/globals.css`
   tokens): no generic redesign, no text over images, no em-dashes in interface text.
5. Card names and rules text belong to Wizards of the Coast; card images load from Scryfall or
   from the player's own custom art. Nothing about cards is ever sold or locked behind payment.
6. Commits are made only by the lead, under the owner's identity, with no assistant
   attribution lines. Agents leave their work uncommitted and report what changed.
7. Report facts: what was run, what the output was, what was not checked. A feature is done
   when it was seen working, not when it compiles.
8. Never start a second XMage server on port 17171; check `pgrep -f mage-server` first.
