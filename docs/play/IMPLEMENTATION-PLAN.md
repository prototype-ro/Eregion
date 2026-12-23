# Eregion Play: implementation plan to a complete first playing experience

Written 2026-12-16 by the lead session, so that any agent can pick the work up if the lead stops.
Goal: the owner and their friends play full Commander games (2 to 4 players) on Eregion, hosted from the owner's Mac, with custom art, without rule errors, stuck games or confusing moments.

Read first, in this order: `docs/play/TEAM.md`, `docs/play/protocol.md`, `docs/play/bridge-as-built-draft.md`, `docs/play/lobby-api.md`, `docs/play/interactions-checklist.md` (inventory of every in-game interaction other clients offer, with what the XMage server exposes).

---

## 0. Rules every agent follows

- Commits only under the owner's identity, no assistant attribution lines, and only when the owner asks. Never push unless asked. Never force-push. `main` is never pushed by an agent.
- The repo is public. Never commit paintings, deck lists, dev card images, `.env` files, tokens, or the owner's email. Never print secrets (`tunnel/bridge.env`, `api.env`, `.env`).
- Do not restart live services without the owner's OK: site `:3000`, API `:8080`, bridge `:8787`, XMage engine `:17171`, the two Cloudflare tunnels. Test on your own ports with copies.
- Never `mvn package` in `play-bridge/` while a live bridge reads `target/` (it rewrites the jar in place). The live bridge runs from a copy (see section 6).
- Do not register new test accounts (sign-up is rate limited). Use the `game5` test users and their decks (session files `g*.json` in the scratchpad, mode 600).
- `:3000` is `next dev`, served to friends through the tunnel: every frontend save is live at once and must compile.
- Visual work: nothing is built for real until the owner picks from 3 to 4 side-by-side variants. The owner rejects pills, glass, neon, badge chips, rounded AI-default UI and skeuomorphism (wood, brass, parchment). The battlefield is a painted place; one real cinematic light.
- Never fetch or copy playmanafold.com (its terms forbid it). Original designs only.
- Mac disk is tight (about 18 GB free): no large files; delete engine copies after use.

## 1. Where things stand (2026-12-16 night)

**Live now** (frontend through `next dev`, bridge restarted earlier today):
- Lobby, seats, invite links, decks from Eregion, tickets.
- 3D painted table with views, custom art, sleeves, playmats, token art, token piles (option).
- Smart passing (passes only when nothing but free mana abilities can be used), hold priority, simultaneous London mulligan with the fan screen, modes as one prompt with repeats, markers (monarch, initiative, day/night), take-back votes, cancel during casting.
- Click to lift and cast, drag to play with 3D carry, choices at the card, mana arc, spotlight with linger, banners, hand count with size alert, take-back offer.
- Effects rework (dark, lightning, freeze, new dust) and the dark colour setting.
- Second round of table fixes from real-game QA (cancel not "resolved", take-back holds auto-pass, mana arc for up-to-one choices, mulligan screen only for bottom picks, modes picker, engine-lost screen, overview card pings). Checked on the mock only; a real-game check is still owed (section 2, A3).
- Social UI shows the log and pointing; talk, spectators and rematch wait for a bridge and API restart.

**Built, not live** (needs restarts, section 6):
- Bridge: social channel (chat, spectators, rematch), token art, review fixes.
- API: spectator tickets (`POST /api/play/lobbies/{code}/watch`), rematch, lobby `ruleLevel` with migration `V28_27__play_rule_level.sql`.
- Manual mode: engine plugin `play-engine-ext/` (jar `eregion-manual-1.4.63.jar`), bridge `Manual.java`/`ManualWire.java`, levels Strict/Relaxed/Free. Needs the plugin jar in `mage-server/plugins/`, one line in `config/config.xml`, and `BRIDGE_MANUAL_ENGINE=on`.

**Interrupted by the usage limit** (work saved in the working tree; resume the same job, read the files first):
1. Bridge fixes (agent "Stage 1 gameplay quick wins"): items in A1 below. It was editing `StateMapper.addActions` when it stopped. Check what is done with `git diff play-bridge/` and the tests.
2. Effects follow-ups: spell chosen from the card's colour/text (rule in A5), shader warm-up, player-hit glow, shatter ripple, robust spell-face splice, lightning cost. It was trimming lightning allocation in `fx/rework.ts`.
3. Manual mode table menus: was about to add hooks in `Table.tsx`. Brief in A4.

**Uncommitted:** about 260 changed files on branch `play-table`. This is the biggest risk of losing work (step A0).

## 2. Milestone A: game night ready (must have, in order)

**A0. Secure the work.** Run all checks (frontend `npx tsc --noEmit` and `npm test`; `play-bridge ./mvnw -q -o test`; `backend ./mvnw -q -o test`), then ask the owner to commit in logical commits (bridge, backend, frontend table, effects, labs, docs). No push unless asked.

**A1. Bridge correctness** (full repro in `scratchpad/stage4/FINDINGS.txt`, harness `stage4/lib4.mjs`, scenarios `node s4.mjs <name>`; real-game QA in `scratchpad/real-qa/`):
- F1 HIGH: `StateMapper.addActions` pairs ability ids and names by index, but XMage sorts names, so clicking one ability runs another. Take id and text from the same record.
- F2 HIGH: repeated identical prompts (several Blood Artist triggers) are treated as refusals; candidates shrink to none and the game locks. Never drop candidates the engine offers; never send `min` > candidates; keep the full trigger order.
- F3 HIGH: battles (Sieges) offered to the wrong side; a not-offered defender makes `Sequencers` answer false forever (livelock). Offer defenders as XMage allows; detect "same question, no progress" and stop with an error.
- Release finished matches: drawn or abandoned XMage matches sit in sideboarding and pin a game thread. With `maxGameThreads=40` the engine filled up today and no game could start (fixed by restart). The bridge must leave/remove the XMage table when a room ends, fails, draws or empties. Test: end 3 games as draw/concede on a private engine and confirm the `GAME` thread count returns to baseline (`jstack`).
- Concede from a non-game thread fails ("Non-game thread can't concede or end games"): route concede through the proper session call.
- Engine connection loss: send the final state and `over` (or `error` code `engine_lost`) instead of leaving the table without a prompt.
- `refuse()`: clients get close 1006 with no reason; send the error JSON and a 4401/4403 close so the page can explain.
- `source` on mana-colour choices and on the opening-hand yes/no; `purpose:"openingHand"` on its pick.
- Rollback request text names the asker, not the receiver.
- Never auto-pass the caster's first priority right after their own spell resolves (take-back race).
- F4: absent seat in combat: after 60 s away, no attacks/no blocks, optional choices declined, logged publicly.
- F5: one blocker on several attackers when allowed.
- F6: image for meld results and Clones of another seat's card (fall back like `tokenImage`).
- F7: delve, convoke, improvise: `special` option on the mana prompt; document it and add it to the table.
- F8: face-down spell owner from the real controller.
- F9: battle defense counters (not "0"), full ability labels with card name instead of `{this}`, face-down 2/2 shown to all, X max capped sensibly, X=0 divide prompt skipped, `distribute.min` documented, library ordering as a real `order` prompt or protocol comment fixed.

**A2. Hosting that survives a night:**
- Friends must not get the dev server. Serve a production build for the tunnel (`next build` then `next start` on its own port, for example 3100) and keep `next dev` on 3000 for work. Real QA saw a player reconnect 6 times in one game because agents saved files. Point the site tunnel at the production port. Every release to friends is a rebuild.
- Mac must not sleep while hosting (`caffeinate -dimsu` for the session, or Energy settings); lid open or external power.
- One start script and one stop script for engine, API, bridge, site, tunnels, in order, with health checks (engine port, `/api/health`, bridge hello, site 200).
- Stable address: quick tunnels expire ("Tunnel not found") and new ones can hit 429. A named Cloudflare tunnel needs a domain (Duet task 7 researches free options). Until then the bridge's AddressAnnouncer keeps the API in step; the site address still changes and must be resent to friends.
- Supabase env (`supabase.env`) is needed before 2026-12-17 for the hosted path; the owner copies it.
- Lobby clean-up: stale started lobbies count against the 10-table limit per user (the test users hit it). The API should close lobbies whose game ended or whose room has been empty for N hours.
- Engine headroom: `-Xmx1536m`, 40 game threads. Log memory after a 4-player game; raise only if needed.

**A3. Real-game QA pass after A1 and the restarts** with two or more browsers (scripts: `scratchpad/qa-table/`, `scratchpad/real-qa/harness.mjs`, `scratchpad/selfplay/two-windows.mjs` for the owner's two-window self-test). Must pass: mulligan, land/creature/targeted spell by drag and by click, cancel, take-back, Command Tower/Arcane Signet arc, modes, attacks with piles, blocks, death triggers, wipe, commander cast/tax/return to command zone, concede, reconnect, rematch, spectator, chat, 4-player game to the end.

**A4. Manual mode in the table** (finish the interrupted job): card menu "By hand" group built only from `object.manual` keys; seat menu (life, counters, draw/mill/scry/surveil/shuffle, untap all, tokens, dice, coin); approval prompt `purpose:"manualApproval"` at the card or seat; manual log lines marked; lobby Rules setting (Strict/Relaxed/Free, host only); rematch keeps the rule level (`SocialService.java` about line 80). Then install the plugin on the live engine (owner OK) and test all three levels.

**A5. Effects choice rule:** red source → lightning; black (and black without red) → dark; tap/freeze text or blue → freeze; others → neutral. Pure function in `lib/play/fx.ts` with tests; `eregion.play.fx` stays as an override. Warm the shaders after load (one-frame hitches of 160 to 200 ms on the first lethal batch today).

**A6. Copy:** every new UI string in `docs/play/copy/en.json` and `pt-BR.json` (social words are only in `lib/play/social/words.ts` today; manual menus and take-back offer are new).

## 3. Milestone B: complete first playing experience

**Rules coverage to test** (each as a scenario in `stage4/s4.mjs` style):
- Commander: tax, the zone-change replacement choice (to command zone or not), partner, background, companion, commander damage per commander, colour identity in deck legality.
- "The Ring tempts you" and ring-bearer choice (the owner's Lord of the Rings decks), amass, the initiative and Undercity, venture into the dungeon (room choice), monarch.
- Choose a card name (Pithing Needle: needs search with autocomplete, not a long list), choose a creature type, choose a number, choose an opponent, votes (Council's Dilemma), secret choices, piles (Fact or Fiction).
- Replacement effect order, damage prevention, "as enters" choices (Clone copy choice), copy of a modal spell, extra turns, extra combats, phasing, sagas, class levels, emblems on the seat, planeswalker loyalty abilities, mutate, connive, escape, foretell cast from exile, cascade into a modal spell, Mindslaver-style control of another player's turn, Karn Liberated restart, "look at an opponent's hand" (Telepathy) shown only to its owner.
- Leaving player in multiplayer: their objects leave (CR 800.4a); hidden-information leak check on every run.

**Table:**
- Battlefield drag of cards already in play exists only in the lab; port it to the real table (same carry weight).
- Mobile: touch drag, long-press menus, phone layout of every prompt, iOS keyboard on chat (16 px font), Safari performance.
- Keyboard help overlay; colour-blind-safe mana and target colours; reduced motion everywhere.
- Clear "what do I do now" line at all times (the owner's friends, who know Magic, got lost in Black Market Connections and Kaalia's attack: every prompt says whose decision, what for, and which card).
- Game log export and a simple replay of the log after the game.
- Turn timer or chess clock (option per lobby), and a gentle "X is thinking" indicator.
- Spectators: custom sleeves/playmats (bridge `imageFor` needs a seat today).
- Rematch: a player who left should not block the vote.

**Looks (owner picks first):**
- Playmats and sleeves: prompts for 7 worlds and 13 sleeves are in `scratchpad/prompts/playmats-sleeves.md`; Duet task 3 adds 12 more.
- FX v2 (Blender) is pushed to `arena-assets` (`deb4187`); copy `Eregion-Share/fx-v2` (92 files, 145 MB, disk permitting) and integrate the six-way smoke shader (Duet task 8 researches it).
- Sound effects (Duet task 6 lists free CC0 sources); mute and volume in the menu.
- Avatars (TFT-like) are parked.

## 4. Milestone C: after the first nights

- Hosting off the Mac: Vercel + Supabase + Render free tiers (repo prepared; Oracle needs a CNPJ). The engine needs a machine with about 2 GB RAM: decide where it runs.
- Accounts: friends list, invites by link, game history, stats per deck.
- Matchmaking by bracket (the deck analysis already computes brackets).
- Moderation: chat report and block, custom art upload review, rate limits per user.
- Legal: Wizards Fan Content Policy notice, Scryfall image use rules, XMage licence notice (MIT; the plugin jar carries it), privacy note covering chat logs.
- Monitoring: health page, log rotation for engine/bridge/API logs, daily database backup.

## 5. Gaps found in this review (not yet owned by anyone)

1. Friends are served by `next dev` (reconnects on every save, slower, dev-only errors shown). See A2.
2. Nothing keeps the Mac awake or restarts services after a reboot or crash.
3. Engine game threads leak on draws and abandoned games (A1); until fixed, restart the engine before a game night and check `jstack <pid> | grep -c '"GAME'` is near 0.
4. Stale lobbies block new ones at 10 per user.
5. Two-player games: CR 103.8a (starting player skips the first draw) is applied; check free first mulligan only with 3+ players (CR 103.5c) on a live 4-player game.
6. The social and manual message types live outside `protocol.ts` unions; decide whether to merge.
7. Rematch code is kept in API memory only (lost on API restart).
8. Approval asks to a player who left are denied only after 60 s.
9. A queued manual action waits for the player's next priority, which smart passing may skip; the table should turn smart passing off while a manual action is queued.
10. The 260-file uncommitted tree (A0).
11. `scratchpad` is temporary: anything worth keeping (QA harnesses `real-qa/`, `qa-table/`, `stage4/`, the prompts file) should move into `play-bridge/qa/` or `docs/` before it is cleared.

## 6. Runbook

Paths: scratchpad `/private/tmp/claude-501/s/462024917594/scratchpad` (temporary). Engine `~/Developer/xmage-engine/dist/xmage/mage-server`, log `~/Developer/xmage-engine/server.log`.

- **Engine** (port 17171): `cd ~/Developer/xmage-engine/dist/xmage/mage-server && nohup /usr/bin/java -Xmx1536m -Dfile.encoding=UTF-8 -Djava.awt.headless=true --add-opens java.base/java.io=ALL-UNNAMED -jar ./lib/mage-server-1.4.63.jar >> ~/Developer/xmage-engine/server.log 2>&1 &`
- **Bridge** (port 8787, runs from the copy `scratchpad/bridge-live/` with `play-bridge.jar` and `lib/`): to update, run tests, build in `play-bridge/` only when no live bridge reads its `target/`, copy jar and lib into `bridge-live/`, then:
  `cd bridge-live && set -a; . ../tunnel/bridge.env; set +a; export EREGION_PLAY_TUNNEL_METRICS=http://127.0.0.1:20241 EREGION_SITE_TUNNEL_METRICS=http://127.0.0.1:20242; nohup /usr/bin/java --add-opens java.base/java.io=ALL-UNNAMED -Djava.awt.headless=true -cp "play-bridge.jar:lib/*:$HOME/Developer/xmage-engine/dist/xmage/mage-server/lib/*" io.eregion.play.bridge.Main >> ../tunnel/bridge-run.log 2>&1 &` (pid in `tunnel/bridge-java.pid`). `bridge.env` must keep `BRIDGE_ALLOWED_ORIGIN` for localhost, or local pages are refused.
- **API** (port 8080): source the root `.env` before `spring-boot:run`, or the assistant features are off.
- **Tunnels:** `cloudflared` quick tunnels with `--metrics 127.0.0.1:20241` (to 8787) and `127.0.0.1:20242` (to 3000); logs `tunnel/bridge.log`, `tunnel/site.log`. After a new bridge address, update `NEXT_PUBLIC_PLAY_BRIDGE_URL` in `frontend/.env.local`.
- **Restart order:** engine, API, bridge, tunnels, site. Check: engine port open, bridge log quiet, a two-seat game reaches the mulligan.
- **QA env:** `QA_API=http://127.0.0.1:8080 QA_BRIDGE=ws://127.0.0.1:<your port>` for `play-bridge/qa/lib.mjs`; foe scripts need header `Origin: http://localhost:3000`.

## 7. Open decisions for the owner

- Effects per colour (A5): white and green get the neutral effect for now; a white "light" effect later?
- Default rules level for new lobbies: Relaxed (current default) or Strict.
- Turn timer: off, soft reminder, or chess clock.
- Where the engine lives after the Mac (Milestone C).
- Stable domain for the tunnel.

## 8. Claude Duet side tasks

Briefs: `~/Documents/Eregion-Duet/TASKS.md`; results land in `~/Documents/Eregion-Duet/results/task-<n>-<name>.<ext>`. Route: 1 and 2 to the bridge engineer (manual actions, rules check), 3 to the owner (sleeve prompts), 4 to QA (scenarios), 5 to the bridge (token art), 6 to the table (sounds), 7 to hosting (A2), 8 to effects (smoke shader).
