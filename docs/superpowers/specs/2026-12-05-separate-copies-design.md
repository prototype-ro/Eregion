# Separate copies of a card

Date: 2026-12-05. Status: built on branch `separate-copies`.

## Problem

A deck line was keyed by card and board (`PRIMARY KEY (version_id, card_id, board)`) and held one art. A second Nazgûl
stacked onto the first, so it could not have art of its own, and the proxy creator kept one thread per card per deck.

## Decisions

- **Identical copies stack, other art splits.** Nazgûl #1 ×2 with one art and Nazgûl #2 ×1 with another are two entries.
- **Each entry has its own proxy thread** (concept, prompt history, notes, approval). The deck's character library stays shared.
- **Identity is a copy number**, not the art: a thread has to exist before its art is uploaded.
  - `deck_version_cards.copy SMALLINT NOT NULL DEFAULT 1`, key `(version_id, card_id, board, copy)`.
  - `proxy_treatments` and `proxy_card_notes` get the same column; one thread per `(deck_id, card_id, copy)`.
  - Every row saved before is copy 1, so nothing already saved changes.
- A new entry takes the highest copy number of the card in the deck plus one. Removing #2 and adding a copy again brings its old thread back, as removing and re-adding a card always has.
- The first entry keeps the keys it had before entries existed: merge choices `cardId|board` (`cardId|board|2` for #2), proxy keys `cardId` (`cardId#2`), so drafts, choices and threads made earlier still match.

## Behaviour

- Card menu: **Add a separate copy** adds ×1 as a new entry with the same art to start with and opens the art picker.
- Search, import and quick add stack onto entry 1. Moving an entry to another board keeps its number.
- A `#2` chip shows only on cards that have more than one entry; single cards look as before.
- Counts, legality, stats, bracket and analysis add a card's entries up. Owned copies are shared across a card's entries.
- Diff, merge, version summaries and card history work per entry ("Nazgûl #2 added", "#2: printing … to …").
- Export: plain and MTGO add entries up ("3 Nazgûl"); with sets and Arena one line per printing; CSV one row per entry.
- Copying someone's public deck joins the entries again, since the copy takes no art.
- Import reads names only, so it cannot tell entries apart: imported cards join entry 1.

## Not done

- A new entry starts with the art of the entry it came from, not the card's default, so the picker opens on it at once.
