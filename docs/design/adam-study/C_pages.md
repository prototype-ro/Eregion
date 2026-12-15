## What each page is made of (decks list, explore, public deck, collection, dialogs, sign-in), in a few lines each

I cannot see rendered screens, hover states, or actual card art. This audit is limited to class names, component structure, copy, and design tokens in the source.

- **Decks list** (`app/decks/page.tsx`): a `shell` plus `Nav`; one huge Pirata One title; three actions (`New deck` filled accent, `Import a list` and `Select` as outlined pills); optional `DeckSelectionBar` or `DeckToolbar`; a skeleton grid; a text-only empty state; `StaggerList` wrapping `DeckTile` or `DeckRow`; `TrashSection`; five dialogs; one fixed toast.
- **Explore** (`app/explore/page.tsx`): `shell` plus `Nav`; huge `Explore` title; one sentence of description; a search field; five mana symbol buttons; bracket, price, and sort selects; optional commander filter pill; a responsive `PublicDeckCard` grid; a `Show more` button; a text-only empty state.
- **Public deck** (`app/explore/[id]/page.tsx`): `DeckBackdrop` art; a back link; a row of metadata pills; huge Pirata One deck name; optional description; a large row of seven or eight actions; `PublicHistory`; group, sort, size, and view controls; a sticky `CardPreview` side panel; `CardList`, `CardStacks`, or `CardGallery`; `StatsSection`; four or five dialogs.
- **Collection** (`app/collection/page.tsx`): `shell` plus `Nav`; huge title; a three-number stats bar; `CollectionSearch`; `Import list`, `Import custom art`, and `Download list` actions; an empty state; filter and sort controls; list view or gallery view; quantity steppers; custom art dialog; import dialog; toast.
- **Dialogs** (`components/Dialog.tsx`): native `<dialog>` with manual focus, body scroll lock, and a GSAP rise. The panel is `rounded-card`, hairline border, black background, and a `black/70` backdrop.
- **Sign-in** (`components/AuthForm.tsx`): a single centered form, max width 460px, with `Display name`, `Email`, and `Password` fields, optional legal text, one accent pill submit button, and a switch link. No product object or card art appears in this component.

## Slop findings per page (each: file and line or class, what it is, why it reads as generic or machine-made, how sure you are)

### Shared tokens

- `app/globals.css` `.art`: `filter: grayscale(1) contrast(1.1)` and only color on hover. This is the direct cause of "mostly black and white". The owner's taste profile rejects pale grey minimalism in favor of real objects and rich color. Confidence: high.
- `app/globals.css` radius and border tokens: `--radius-card: 28px`, `.pill` using `border-radius: 999px`, and `--line` at `rgba(242, 242, 240, 0.14)`. These produce the same hairline pill on every control. Confidence: high.

### Decks list

- `app/decks/page.tsx` primary and quiet actions: `New deck` uses `bg-accent`; `Import a list` and `Select` both use `pill min-h-14 rounded-full border`. All three have the same height, radius, and padding. The primary action is only a fill color away from the quiet actions. This is a default generated layout. Confidence: high.
- `app/decks/page.tsx` loading skeleton: `aspect-[5/4] rounded-card bg-surface`, then `h-5 w-2/3 rounded-full bg-surface` and `h-4 w-1/2 rounded-full bg-surface`. A grey rounded box and two grey bars is the generic dashboard placeholder, not a deck or card-shaped placeholder. Confidence: high.
- `app/decks/page.tsx` empty state: `max-w-[460px] border-t border-line pt-8` with two text lines only. No card, no art, no object. Confidence: high.
- `app/decks/page.tsx` outer grid: `grid-cols-[repeat(auto-fill,minmax(260px,1fr))] gap-x-5 gap-y-10`. The page is another responsive card grid. Without seeing `DeckTile` or `DeckRow`, the surrounding structure is generic. Confidence: medium.

### Explore

- `app/explore/page.tsx` color filter: the five mana buttons use `flex size-9 items-center justify-center rounded-full border`, and the unselected state is `border-line opacity-50`. The five colors are the one piece of domain identity in the toolbar, and they are greyed out by default. Confidence: high.
- `app/explore/page.tsx` filter selects: `filterSelect` is `min-h-9 rounded-full border border-line bg-surface px-4`. The same pill is used for bracket, price, and sort. Repeated neutral capsules blur the controls together. Confidence: high.
- `components/PublicDeckCard.tsx` metadata line: `by {owner}, v{version}, {cardCount} cards, {price}, {colorIdentity}` all in one `font-mono text-[13px] text-muted`. Deck identity is reduced to a single grey sentence. Confidence: high.
- `components/PublicDeckCard.tsx` fallback: `aspect-[4/5] rounded-card border border-line bg-surface`. An empty hairline box stands in for a deck with no art. Confidence: high.
- `app/explore/page.tsx` empty state: `No shared decks yet` plus two grey paragraphs and one button. Text-only, no card object. Confidence: high.
- `app/explore/page.tsx` grid: `grid gap-x-5 gap-y-8 sm:grid-cols-2 lg:grid-cols-4 2xl:grid-cols-6`. Standard responsive card grid with no domain expression. Confidence: medium.

### Public deck

- `app/explore/[id]/page.tsx` metadata row: seven spans using `rounded-full border border-line px-3.5 py-1.5`. By, version, color identity, price, bracket, and legality are all the same neutral capsule. This is pill overload and weak data hierarchy. Confidence: high.
- `app/explore/[id]/page.tsx` action row: up to eight buttons, six of them `btn.large.secondary`, one `btn.large.primary`. All are the same size and sit in one `flex flex-wrap gap-2.5` row. The primary `Copy to my decks` does not lead the eye. Confidence: high.
- `app/explore/[id]/page.tsx` view control: `flex gap-1 rounded-full border border-line p-1`, with selected state `bg-ink text-bg`. A generic segmented pill, not a card or library control. Confidence: high.
- `app/explore/[id]/page.tsx` group and sort selects: each is `min-h-9 ... rounded-full border border-line bg-surface`. Same generated control as Explore. Confidence: high.

### Collection

- `app/collection/page.tsx` list thumbnails: `Image` uses `className="object-cover grayscale"`. The collection is an inventory of objects; making every art crop grey erases the domain. Confidence: high.
- `app/collection/page.tsx` stepper: `flex h-11 w-11 items-center justify-center rounded-full border border-line` with `-` and `+`. This is the standard dashboard quantity control. For cards, it could feel like handling copies. Confidence: medium.
- `app/collection/page.tsx` gallery tile: `aspect-[488/680] overflow-hidden rounded-[14px]`. It is a rounded rectangle, not a Magic card frame. The quantity badge is another tiny `rounded-full bg-bg` pill. Confidence: medium.
- `app/collection/page.tsx` empty state: `Nothing here yet` plus instructions in plain text. No object. Confidence: high.
- `app/collection/page.tsx` toolbar: the filter input, sort select, and list/gallery switch all use the same pill and hairline patterns as the other pages. Confidence: high.

### Dialogs

- `components/Dialog.tsx` panel: `rounded-card border border-line bg-bg p-0`, with `backdrop:bg-black/70`. It is a generic modal shell. No dialog inherits the game's object language unless the child supplies it. Confidence: high.
- `components/Dialog.tsx` width system: fixed `w-[min(520px,94vw)]`, `760px`, `1120px` with no visual difference between a confirmation and a card art picker. Confidence: medium.

### Sign-in

- `components/AuthForm.tsx` structure: a bare form with `flex w-full max-w-[460px] flex-col gap-5`. There is no card art, card back, commander, or table object. The screen is a standard SaaS login. Confidence: high.
- `components/AuthForm.tsx` inputs and labels: `text-sm text-muted` labels and `field.lg` pills. It matches the app, but the surrounding page is visually empty. Confidence: high.
- `components/AuthForm.tsx` error: `rounded-2xl border border-danger-line bg-danger/10 px-4 py-3`. Standard alert box. Confidence: high.

## Where the domain is being wasted (Magic has five colours with strong identities, card art, mana symbols, frames, rarity, formats: where could the product's own subject carry the colour and character instead of chrome?)

- **Mana colour as chrome.** The five mana buttons in `app/explore/page.tsx` are grey until selected. The five colours should be visible as five colours, with the selected one filled and the others still carrying their own hue. `components/Mana.tsx` should drive the colour identity, not opacity.
- **Card art as atmosphere.** `app/globals.css` turns `.art` grayscale. `DeckBackdrop` exists in the public deck page, so the app already knows how to use art behind content. That same mechanism could carry the current deck's commander identity on the decks list and collection pages.
- **Card frames and rarity.** Collection gallery items are bare rounded rectangles. A card frame, rarity marker, or mana cost on the tile would make the collection read as a collection of Magic cards rather than image thumbnails.
- **Colour identity in metadata.** `sortColors(detail.deck.colorIdentity)` renders text like "WUBR". Those letters should render as mana pips, at small size, in the public deck header and `PublicDeckCard`.
- **Bracket and legality.** Bracket is rendered as `Owner says bracket 3` or `Bracket 3` in a grey pill. Brackets could be a compact numbered marker with its own treatment, differentiated from legal status.
- **Empty states.** The app has no product object in its empty states. The domain asset, card art, is available through `CardArt` and is used on the landing page. Empty deck, collection, and explore states could show selected card art or a card back.
- **The lands and mana curve.** `StatsSection` is mounted but its visual language is invisible here. The domain's mana curve and five colours could do more visual work than the neutral pills around it.
- **Dialogs.** A card picker, custom art dialog, or deck deletion confirmation could carry a card object, not just text inside a black rounded panel.
- **Sign-in.** The form is a plain white-on-black login. A single card back or commander art edge would place the user in a deck builder, not a generic developer app.
- **Formats and version history.** The app's core idea is a version timeline. Magic frames, card backs, and mana pips are mostly unused in the UI around that timeline.

## Copy audit (ten strings that sound templated, with a rewrite each)

| Current string | Where it is | Rewrite |
|---|---|---|
| "Could not load your decks." | `app/decks/page.tsx` error fallback | "Eregion could not read your decks. Try again." |
| "No decks yet. Press New deck, name it, then add cards and save your first version." | `app/decks/page.tsx` empty state | "No decks yet. New deck opens an empty slate. Name it, add a commander, then save your first version." |
| "Want ideas first? Browse decks other players shared" | `app/decks/page.tsx` empty state link | "Not sure what to build? Browse shared decks." |
| "No deck matches. Clear the filters" | `app/decks/page.tsx` no-match state | "No decks match these filters. Clear the filters." |
| "Decks other players chose to share. Each one shows the version its owner picked." | `app/explore/page.tsx` subtitle | "Shared decks, shown exactly as their owners saved them. Open one to see the versions behind it." |
| "Should that be "Loading decks"?" No. Use: "Loading decks." | `app/explore/page.tsx` loading fallback | "Opening shared decks." |
| "No public decks match. Try clearing the search or the filters." | `app/explore/page.tsx` no-match state | "Nothing public matches. Clear the search or try a different colour." |
| "No shared decks yet." | `app/explore/page.tsx` empty state | "No one has shared a deck yet." |
| "Nothing here yet. Search for a card above, or use Import list to paste what you own. Once it has cards, switch on Check collection in a deck to see which of its cards you still need." | `app/collection/page.tsx` empty state | "Your collection is empty. Search a card above or import a list. In a deck, turn on Check collection to see what you are missing." |
| "Working" | `components/AuthForm.tsx` submit busy state | "Signing in" or "Creating account", depending on mode |

## Ten highest-value changes, ordered, each with the exact files to touch

1. **Turn card art back on by default.** Remove the grayscale default from card art and collection thumbnails. Keep colour as the normal state; if a monochrome mode is wanted, make it a user preference, not the first impression. Touch `app/globals.css` (`.art` and `.group:hover .art`) and `app/collection/page.tsx` (`object-cover grayscale`).

2. **Give the five mana colours real presence.** Add W, U, B, R, G colour tokens, styling the Explore filter buttons as five distinct pips rather than grey circles. Touch `app/globals.css`, `app/explore/page.tsx`, and `components/Mana.tsx`.

3. **Break the pill overload.** Reserve pills for primary and single-step actions. Move metadata and filters to a flatter, data-like treatment: smaller radius, tighter borders, clearer state. Touch `lib/ui.ts` as the standard source, then `app/explore/page.tsx`, `app/explore/[id]/page.tsx`, `app/decks/page.tsx`, and `app/collection/page.tsx`.

4. **Replace text-only empty states with a card object.** Use the existing `CardArt` or the landing sample art in the decks, explore, and collection empty states. Touch `app/decks/page.tsx`, `app/explore/page.tsx`, and `app/collection/page.tsx`.

5. **Redesign `PublicDeckCard` as a poster, not a template card.** Full-bleed commander art, deck name set on or beside the art, visible mana pips, and small edge metadata. Touch `components/PublicDeckCard.tsx` and `components/Mana.tsx`.

6. **Collapse the public deck action row.** Keep `Copy to my decks` as the single primary. Move `Share link`, `Export`, `Sample hand`, `Print checklist`, and `Copy for Discord` behind one menu or a quieter row. Touch `app/explore/[id]/page.tsx` and `lib/ui.ts`.

7. **Make the public deck metadata readable as data, not pills.** Differentiate author, version, colour identity, price, bracket, and legality. Colour identity should be pips; price should be mono data; bracket should be a bracket marker. Touch `app/explore/[id]/page.tsx` and `components/BracketPill.tsx`.

8. **Give the collection a card-collecting visual language.** Use card-shaped gallery tiles, rarity or set markers, and quantity controls that read as copies owned rather than generic steppers. Touch `app/collection/page.tsx`.

9. **Make dialogs feel like objects from Eregion.** Add a consistent content area that can show card art, a card back, or a five-colour edge, rather than a plain black modal. Touch `components/Dialog.tsx` and any child dialogs opened from `app/decks/page.tsx`, `app/explore/[id]/page.tsx`, and `app/collection/page.tsx`.

10. **Fix loading and copy states to sound like a deck builder, not a template.** Remove `Loading`, `Working`, `Show more`, and `No X yet` phrasing. Use the rewrites in the copy audit. Touch `app/decks/page.tsx`, `app/explore/page.tsx`, `app/collection/page.tsx`, and `components/AuthForm.tsx`.