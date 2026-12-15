## What these screens are

`DeckBuilder.tsx` renders one screen: the deck editing workspace. It owns the header, version timeline, mainboard, sideboards, stats, dialogs, and command dock.

`globals.css` and `lib/ui.ts` are not screens. They define the shared design tokens and the button, field, tag, and control standard used by DeckBuilder.

## Slop findings

1. `DeckBuilder.tsx:1020-1068` Header status row. The code renders five near-identical glass pills: version status, privacy, bracket, description, and backdrop. The shared classes are `glass inline-flex min-h-9 ... rounded-full px-3.5 text-[13px]`. This is the row of identical pills the design direction forbids. I am inferring the visual result from the repeated classes. Fix: keep the version status as plain text, keep privacy as the only glass control, and move `Add/Edit description` and `Backdrop` into a `Deck settings` menu.

2. `DeckBuilder.tsx:1307-1328` Mainboard action bar. The code renders seven equal quiet buttons: `Advanced search`, `Edit list`, `Import list`, `Export`, `Sample hand`, `Print checklist`, `Shopping list`. Every one uses `btn.quiet text-sm`. This reads as a generated row of all-actions-equal. Fix: make `Edit list` the only secondary button, keep `Advanced search` and `Import list` as quiet, and move `Export`, `Sample hand`, `Print checklist`, and `Shopping list` into an overflow menu.

3. `DeckBuilder.tsx:127-128, 938, 951` Local input styles. The code defines a local `field` string that nearly duplicates `STD_FIELD.md`, but uses `text-sm` instead of the standard `text-[13px]`. The note and variant name inputs render 1px larger than every other field. Fix: import `field` from `@/lib/ui` and use `field.md`, then delete the local constant.

4. `DeckBuilder.tsx:1163, 1173` Recovered draft buttons. The code renders `Restore them` with a bespoke `press` class and `Discard` with a bespoke `pill` class. `press` does not exist in the supplied UI standard, and `pill` repeats styles already covered by `btn.secondary`. This is ad hoc button styling. Fix: use `btn.primary` for `Restore them` and `btn.secondary` for `Discard`.

5. `DeckBuilder.tsx:1113, 1295` Data counts. The code renders `Size: {total}` and `Mainboard {count}` as ordinary sans text. The token file states data counts should use `font-mono`. The mainboard count also uses `text-muted`, so the most important count on the page is visually weak. Fix: add `font-mono` to both counts, and use `text-accent-text` for the mainboard count.

## Where colour is missing and what object could carry it

- `DeckBuilder.tsx:1009` The commander color identity is computed as `identity` but only passed to `atmosphereAccent` and `PageAtmosphere`. The visible header around line 1080 never shows mana pips. The commander identity could carry full-colour mana pips beside the format line.
- `DeckBuilder.tsx:1295` The mainboard count is `text-muted`. The count object could carry Lyon Blue: `text-accent-text` is `#5db1cf` on dark and `#0b4e66` on light.
- `DeckBuilder.tsx:1219-1221, 1382-1391` The Basic/Advanced mode and List/Stacks/Gallery selected state use `bg-ink text-bg`. These selections are black and white. The selected object could use a tinted Lyon Blue state, for example `bg-[color-mix(in_srgb,var(--accent)_16%,transparent)] text-accent-text`, without competing with Save.
- `DeckBuilder.tsx:1040-1051` The bracket select inherits default ink text whether set or not set. A set bracket could use `text-accent-text`; unset could stay `text-muted`.

## Action hierarchy

Header bar, `DeckBuilder.tsx:1020-1068`: actions are `Change visibility`, `Set bracket`, `Add/Edit description`, `Backdrop`. No primary belongs here. Keep `Change visibility` as the only glass control. Move `Add/Edit description` and `Backdrop` to a `Deck settings` menu.

Timeline and draft row, `DeckBuilder.tsx:1193-1254`: actions include `Hide/Show`, `Basic`, `Advanced`, `Save new version`, `Save as a variant`, `Discard`, and the separate `VersionActions` component. `Save new version` at line 956 is already the primary. Keep it the only solid blue action. `Save as a variant`, `Discard`, and `Cancel` should stay quiet.

Mainboard bar, `DeckBuilder.tsx:1307-1328`: actions are `Advanced search`, `Edit list`, `Import list`, `Export`, `Sample hand`, `Print checklist`, `Shopping list`. No row-level primary belongs here because Save is already the screen primary. `Edit list` should be the only secondary. `Advanced search` and `Import list` stay quiet. Move `Export`, `Sample hand`, `Print checklist`, and `Shopping list` to a menu.

Command dock, `DeckBuilder.tsx:1375-1480`: actions are `Undo`, `Save`, view switching, group, sort, collection check, and size. `Save` is already primary and should stay primary. `Undo` stays quiet. `Check collection` and `Size` are display settings and can move to a `Display` menu.

## Copy findings

`DeckBuilder.tsx:217`  
Current: `You call it bracket 3` and `Your bracket is cleared`  
Replacement: `Bracket set to 3` and `Bracket cleared`

`DeckBuilder.tsx:449`  
Current: `setToast("Undone");`  
Replacement: `setToast("Undid your last change");`

`DeckBuilder.tsx:523-524`  
Current: `Nothing here yet. Cards you might play go here.` and `Nothing here yet. Cards you are weighing up go here.`  
Replacement: `Maybeboard is empty. Search for a card to add.` and `Considering is empty. Search for a card to weigh.`

`DeckBuilder.tsx:1046-1050`  
Current options: `Your bracket: not set`, `Your bracket: 1`, `Your bracket: 2`, `Your bracket: 3`, `Your bracket: 4`, `Your bracket: cEDH`  
Replacement options: `Not set`, `1`, `2`, `3`, `4`, `cEDH`

`DeckBuilder.tsx:1113`  
Current: `<p>Size: {stats.totalCards} | Est. Cost: ${stats.totalPriceUsd.toFixed(2)}</p>`  
Replacement: `<p>{stats.totalCards} cards · ${stats.totalPriceUsd.toFixed(2)}</p>`

`DeckBuilder.tsx:1184`  
Current: `New here? A one minute tour shows what each part of this page does.`  
Replacement: `Take the 1-minute deck builder tour.`

## What is already good and must stay

- The token model in `globals.css` is strong: one dark theme, one explicit light theme, one accent blue, and a contained danger exception.
- The button standard in `lib/ui.ts` is correct: primary, secondary, quiet, danger, dangerSolid, and glass. Do not collapse these into generic classes.
- Save is already the single primary action on the screen. The dock only repeats Save while the draft row is off screen, `DeckBuilder.tsx:1000-1006, 1474-1478`.
- The draft row only appears when there is something to save, `DeckBuilder.tsx:514, 1249-1251`.
- The draft recovery, beforeunload warning, and undo history are deliberate and should stay.
- The command dock only appears when the mainboard is near, or when the deck is nearly empty, `DeckBuilder.tsx:317-325`.
- The header backdrop uses chosen card art or the commander art. The atmosphere tint uses the commander identity. Both are object-driven colour. Keep them.