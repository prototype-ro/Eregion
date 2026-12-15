## What these screens are

**Deck page (`src/app/decks/[id]/page.tsx`)**
Loads a deck, its timeline, and the player collection in parallel, then mounts the deck builder. Handles auth redirects, load errors, and a loading state.

**Account page (`src/app/account/page.tsx`)**
A scrolling account settings page split into profile, password, sign-ins, following, deck history, data export, and account deletion. Each section carries its own small actions.

**Diff view (`src/components/DiffView.tsx`)**
Read-only comparison of two deck versions. It lists added and removed cards, quantity, printing and tag changes, then shows stat tiles and a mana curve.

**Public history (`src/components/PublicHistory.tsx`)**
Shows the version history of a shared deck as expandable rows. Each row lists the owner note, card change counts, and can load a diff for that version.

**Sample hand (`src/components/SampleHand.tsx`)**
Practice opening hand dialog inside a deck screen. It shuffles the main board, supports mulligans, bottoming cards, and drawing turns.

**Custom art (`src/components/CustomArtSection.tsx`)**
Manages custom art for one card: upload, choose current art, and delete with confirmation. Art is displayed as card-shaped previews.

**Export dialog (`src/components/ExportDialog.tsx`)**
Copies or downloads a deck text export for other sites and games. It has a format select, optional bench cards, a preview, copy, and download.

**Pitch picker (`src/components/builder/proxy/PitchPicker.tsx`)**
Shows three AI-generated card concept pitches. The user can edit one and send it on to write the card.

**Character picker (`src/components/builder/proxy/CharacterPicker.tsx`)**
Picks a race and character for a proxy card. The deck library comes first because those designs are locked.

## Slop findings
Appearance conclusions are inferred from Tailwind and CSS class strings, not from a rendered screen.

1. **Error messages on Account use the add colour, not danger.** `src/app/account/page.tsx` lines 17-23. The code renders `bad` messages as `border-add-line bg-add-bg text-add-text`, which is the blue add treatment. Why it looks wrong: destructive or failed actions should never read as "added" or informational. Concrete fix: change the `bad` branch to `border-danger-line bg-danger/10 text-danger`, and keep the non-bad branch on `border-line bg-surface`.

2. **Custom art delete confirmation uses ad-hoc buttons.** `src/components/CustomArtSection.tsx` lines 149-154. It renders a hand-written solid red button and a `.pill border-ink` Keep button. Why it looks generated: the app already has `btn.dangerSolid`, `btn.secondary`, and `btn.quiet` in `lib/ui`, but this component invents new sizes and mixes systems. Fix: use `btn.dangerSolid` for Delete and `btn.secondary` for Keep.

3. **Account page has a hidden Home link inside Delete account.** `src/app/account/page.tsx` lines 329-331. The code renders `<p class="sr-only"><Link href="/">Home</Link></p>` after the delete dialog trigger. No nearby code needs it, and screen readers get a lone unrelated link. Fix: remove it. The page already has the skip link from `globals.css`.

4. **Loading states are plain muted text.** `src/app/decks/[id]/page.tsx` line 83 and `src/app/account/page.tsx` line 36. Both render only a paragraph such as `Loading the deck.` or `Loading.` on the background. This contradicts the design direction that loading states show a card object. Fix: render a card-shaped skeleton or card back with `aspect-[488/680]`, `rounded-[10px]`, `bg-surface`, and a subtle `border-line`; keep the text as a status line under it.

5. **CharacterPicker has a one-off select style.** `src/components/builder/proxy/CharacterPicker.tsx` lines 15-16. It defines `select` as `rounded-xl border-line bg-surface px-3 text-[13px]`. Why it looks inconsistent: fields elsewhere are pills via `lib/ui` and use the global focus ring. Fix: import `field` from `@/lib/ui` and use `field.md` on both selects. Remove the local `select` constant.

6. **DiffView heading is a vague editorial phrase.** `src/components/DiffView.tsx` line 180. It renders `h2` with "Stat shift". Why it reads as generated: "stat shift" describes movement in the abstract, not the object. Fix: use "Deck stats" or "Mana and card counts".

7. **PublicHistory heading is narrative filler.** `src/components/PublicHistory.tsx` line 73. It renders "How it got here". Why it reads as generated: it is a blog-article phrase, not a label for the object. Fix: use "Version history" or "Deck history".

8. **Custom art heading is too terse.** `src/components/CustomArtSection.tsx` line 103. It renders `h3` with "Custom". Why it reads as sloppy: it does not name the object, and "Custom" alone is a modifier. Fix: use "Custom art" or "Custom art for this card".

9. **Custom art add tile is a generic dashed upload box.** `src/components/CustomArtSection.tsx` lines 166-174. It shows a dashed border with a large plus and "Add art". Why it reads as sloppy: it is a generic file-upload dropzone, not a card object. Fix: keep the file input accessible, but draw a card-shaped placeholder with the plus and "Add art" over it. Use `--add-bg`, `--add-line`, and `--add-text` so the addition reads as a card object.

10. **PitchPicker uses video-production vocabulary.** `src/components/builder/proxy/PitchPicker.tsx` lines 21 and 40-41. It renders "Pick a staging" and "Write this one". Why it reads as generated: "staging" comes from film or pipeline language, and "this one" is a weak pronoun. Fix: heading "Choose a pitch to turn into a card", button "Write a card from this pitch".

11. **DiffView board tags are the same gray pill for every non-main board.** `src/components/DiffView.tsx` lines 13-16. The component renders a neutral rounded pill with `capitalize`. Why it looks generic: rows of identical pills without object colour. Fix: use plain muted text for sideboard, `--add-line` and `--add-text` for maybe/considering, and `--accent-text` for tokens. Or drop the pill and show a small text label.

12. **Sample hand fallback for missing art is only text.** `src/components/SampleHand.tsx` line 137. It renders a card-shaped surface with `text-xs` and the name. Why it looks incomplete: the card is the dominant object; a bare gray rectangle reads as a broken image. Fix: render a simple card back or frame with the card name and a thin `--accent-text` border, keeping the card proportions.

## Where colour is missing and what object could carry it

- **Deck and account loading states.** Both are raw text on background. The missing object is a card back or card-shaped skeleton. It can carry `--line`, `--surface`, and the art area, with one small `--accent-text` shimmer or plus.

- **DiffView stat tiles.** Lines 111-138. Only Average mana value gets `--accent-text` when its delta changes. Cards and Lands stay neutral at 119-128 even when they change. The object that could carry colour is the changed value or delta. Set `accent` to true for Cards when `stats.totalDelta !== 0`, and for Lands when `stats.landsDelta !== 0`.

- **DiffView board tags.** The board is an object with different meanings, but all non-main boards are gray pills. Colour could come from `--add-text`, `--accent-text`, or plain `--muted` by board type.

- **CustomArtSection Add art tile.** Lines 166-174. The object is the card the art will live on. The empty state is currently colourless. Use `--add-bg`, `--add-line`, and `--add-text` for the card-shaped placeholder and plus.

- **SampleHand fallback cards.** Line 137. The card object loses all colour when art is missing. It can carry a `--accent-text` border or a card back texture instead of plain `bg-surface`.

- **PitchPicker selection.** Every pitch is `border-line bg-bg`. There is no selected or focused object. A chosen pitch can carry `--accent-text` border or a small accent strip, while the others stay neutral.

- **Already carrying colour correctly:** Atmosphere uses WUBRG OKLCH values by commander identity, Meter uses `bg-accent-text`, PublicHistory uses add/danger/muted deltas, DiffView uses add and muted for added/removed, and CustomArtSection selected art uses `outline-accent-text`.

## Action hierarchy

**Account page**
- Profile section: "Send the link again" at line 88 is currently a custom pill. If the email is unconfirmed, this should be the page's primary action. Otherwise it should be secondary.
- Password section: "Change password" at line 135 is already `btn.large.primary`. When email is unconfirmed, this competes with the resend action. Keep one primary per page state.
- Sessions section: "Sign out everywhere" at line 162 is correctly secondary.
- Following section: "Unfollow" at line 255 is correctly quiet.
- Your data section: "Download my data" at line 299 is correctly secondary.
- Delete account: "Delete my account" at line 316 is correctly danger. No action should move to a menu; the sections already separate them.

**Deck page**
- This file has only the error recovery link "Back to your decks" at line 78. No primary action lives in this file; the builder actions are out of scope. Keep the link as a quiet text link, not a button.

**Diff view**
- No actions. Nothing to promote or move.

**Public history**
- Version rows are the main controls, plus "Show all N versions" at line 139. The version rows are read-only expansion controls, not primary actions. Keep them as enabled row buttons. Move none to a menu.

**Sample hand**
- Bottom bar lines 144-156: "New hand" primary, "Mulligan" secondary, "Draw a card" secondary, "Close" quiet. This is correct. Move none to a menu.

**Custom art section**
- "Add art" should be the one primary action. It is currently a dashed label, not a standard button. Convert the visible trigger to `btn.primary` or keep the whole card-shaped tile as a primary-styled file input.
- Per-art "Delete" at line 158 should remain quiet text.
- Delete confirmation "Delete" at line 149 should use `btn.dangerSolid`. "Keep" at line 152 should use `btn.secondary`.
- Move none to a menu.

**Export dialog**
- Bottom bar lines 124-133: "Copy" is the primary action. Keep it.
- "Download .txt/.csv" is a real alternative. Keep it secondary.
- "Close" at line 131 should move from secondary to quiet. It is the way out, not an equal alternative.
- Move none of the three into a hidden menu; a three-item dialog bar is acceptable once Close is quiet.

**Pitch picker**
- Each pitch has "Write this one" as secondary at line 40. The chosen pitch should offer the primary action, and the other two should remain secondary. "Close" at line 25 is already quiet.

## Copy findings

| File | Line | Exact string | Replacement |
|---|---|---:|---|
| `src/app/decks/[id]/page.tsx` | 83 | `Loading the deck.` | `Opening the deck and its latest saved version.` |
| `src/app/account/page.tsx` | 36 | `Loading.` | `Loading your account, decks, and history.` |
| `src/components/DiffView.tsx` | 180 | `Stat shift` | `Deck stats` |
| `src/components/PublicHistory.tsx` | 73 | `How it got here` | `Version history` |
| `src/components/CustomArtSection.tsx` | 103 | `Custom` | `Custom art` |
| `src/components/builder/proxy/PitchPicker.tsx` | 21 | `Pick a staging` | `Choose a pitch to turn into a card` |
| `src/components/builder/proxy/PitchPicker.tsx` | 41 | `Write this one` | `Write a card from this pitch` |
| `src/components/builder/proxy/CharacterPicker.tsx` | 28 | `Let the deck decide` | `Any race` |
| `src/components/builder/proxy/CharacterPicker.tsx` | 39 | `Any of them` | `Any character` |
| `src/components/PublicHistory.tsx` | 92 | `No note` | `No note from the owner` |
| `src/components/ExportDialog.tsx` | 62 | `Could not copy by itself. The text is selected, so press Ctrl or Cmd and C.` | `Clipboard blocked. The text is selected, so press Ctrl/Cmd+C to copy.` |
| `src/app/account/page.tsx` | 88 | `Send the link again` | `Email the confirmation link again` if this remains the primary action. |

## What is already good and must stay

- `Metrics/Meter.tsx` animation is motion-safe, `aria-hidden`, and lets reduced motion show the value.
- `Atmosphere.tsx` correctly maps WUBRG identity into OKLCH glows and hides colorless.
- `GameChangerBadge.tsx` shows "GC" visually and "Game Changer" to screen readers.
- `SortDirectionButton.tsx` has a clear accessible label and title.
- `DiffView.tsx` uses line-through and muted text for removed cards, and add-text for added mana costs.
- `PublicHistory.tsx` uses mono for versions, dates, and counts, and includes accessible labels for change counts.
- `SampleHand.tsx` uses crypto random values, names the mulligan requirement clearly, and does not save anything.
- `CustomArtSection.tsx` validates file type and size before upload and documents that the server rechecks.
- `ExportDialog.tsx` remembers the last format and falls back to selected text when clipboard is blocked.
- Account page forms use proper `autoComplete`, `htmlFor`, and `role="alert"`/`role="status"`.
- Deck page correctly redirects to login on 401 and keeps the loaded builder mounted across version changes.