## What these screens are

**AnalysisBlocks.tsx**  
Renders the statistics panels for bracket, built-around theme, consistency, setup speed and combos. Uses repeated list rows, meter bars and an SVG mana-per-turn chart.

**CardViews.tsx**  
Renders the card stacks and gallery views for a deck. Stacks show overlapping card strips; gallery shows full card images in a grid.

**ImportDialog.tsx**  
Dialog for importing a decklist from pasted text, a file, or a link. It has edit, working and review steps before merging cards into the deck.

**StatsSection.tsx**  
Wraps the headline deck figures, composition, curve and analysis blocks into the page section. Chooses when estimates are shown based on deck size.

**MergeDialog.tsx**  
Previews a branch merge, shows changed cards and conflicts, and asks for choices before creating a new version.

**AnalysisOverview.tsx**  
Renders the estimated win turn bar, deck health ring and archenemy level. Uses halftone dot screens and an estimated turn pin.

**CardList.tsx**  
Renders the deck as a compact list of card rows. Rows include quantity, card name, badges, plus/minus steppers and a dots menu.

**CardSearch.tsx**  
Search field with dropdown results. Results show a small art thumbnail, card name, type, collection status and add buttons.

**CardMenu.tsx**  
Context menu for one card. Includes details, printing, tags, quantity, board moves, commander actions and removal.

## Slop findings

**1. Search result art is always grayscale**  
File: `src/components/builder/CardSearch.tsx`, lines 120-129.  
The `Image` at line 127 has the class `object-cover grayscale`. The code renders every result thumbnail desaturated. This reads as a placeholder state, not the actual object. The design direction says colour belongs to the objects.  
Fix: remove `grayscale` from line 127. Keep `object-cover`. If a card has no art, use a fallback frame with the card's colour identity.

**2. Empty board state is plain text**  
Files: `src/components/builder/CardList.tsx`, line 156; `src/components/builder/CardViews.tsx`, lines 18-20.  
Both render `Nothing here yet. Search above to add cards.` as a muted paragraph. There is no card object.  
Fix: render an outlined card-sized element with the same `aspect-[488/680]` ratio and the text inside or below it. This makes the empty state read as an empty hand, not a missing feature.

**3. Loading state is a bare paragraph in StatsSection**  
File: `src/components/builder/StatsSection.tsx`, lines 108 and 152.  
Both output `Reading the deck` or `Reading the deck.` with no object. The section has a `deckName` prop available.  
Fix: show a small card skeleton or card back next to the status. Replace the line 152 paragraph with a status row that includes a card object and names the deck.

**4. ImportDialog working step is plain text**  
File: `src/components/builder/ImportDialog.tsx`, lines 242-245.  
The working step renders `Reading the deck from the link.` and `Matching ${step.count} card names on Scryfall.` as two unstyled paragraphs.  
Fix: keep one status line, but put a card-sized placeholder or card back behind it. Name the object being read, such as the pasted deck or link target.

**5. MergeDialog loading text is generic**  
File: `src/components/builder/MergeDialog.tsx`, line 112.  
Renders `Comparing the two lines.` as muted text while the preview loads. No card object.  
Fix: render two small card outlines or face-down card backs side by side. Replace the text with `Comparing ${branch.name} with ${target}.`

**6. Secondary roles become a row of identical pills**  
File: `src/components/builder/CardList.tsx`, lines 124-130.  
Each secondary role renders as `rounded-full border border-line px-2 py-px text-xs text-muted`. When `showRoles` is true, this becomes a row of identical pills.  
Fix: drop the pills. Render role names as plain muted text separated by ` · `. If roles are actionable, move them to the card menu.

**7. CardSearch action buttons use raw pill and press classes**  
File: `src/components/builder/CardSearch.tsx`, lines 162, 172 and 181.  
`Commander`, `Maybe` and `Add` use direct `pill` or `press` class strings. They bypass the standard button variants, so hover, focus and active states differ from the established buttons.  
Fix: import `btn` from `@/lib/ui`. Use `btn.secondary` for `Commander` and `Maybe`, and `btn.primary` for `Add`.

**8. ImportDialog uses raw pill and press buttons in both steps**  
File: `src/components/builder/ImportDialog.tsx`, lines 205-207, 232-237 and 302-315.  
The file button label and the Cancel/Import and Back/Add buttons use direct `pill` and `press` strings instead of the shared button standard.  
Fix: use `btn.secondary` or the secondary field label style for file choose, `btn.secondary` for Cancel and Back, and `btn.primary` for Import and Add.

**9. AnalysisOverview hardcodes cool white dots and strokes**  
File: `src/components/builder/AnalysisOverview.tsx`, lines 77-78, 140 and 214.  
The halftone screens and ring strokes use `rgba(241,243,255, ...)`. This is a cool blue-white that reads as default Tailwind slate/blue-white against warm dark neutrals. This is an appearance guess based on the class.  
Fix: use `var(--text)` or `color-mix(in srgb, var(--text) 12%, transparent)`. Keep the current alpha ranges.

**10. AnalysisBlocks placeholder panels are plain text**  
File: `src/components/builder/AnalysisBlocks.tsx`, lines 33-39.  
`Placeholder` renders a `Panel` with a single muted paragraph. The StatsSection uses it for missing analysis in lines 178-187.  
Fix: add a card object or a small visual motif to the placeholder, such as a face-down card shape beside the existing copy.

**11. Bracket circles use a hardcoded white border**  
File: `src/components/builder/AnalysisBlocks.tsx`, line 66.  
The inactive bracket numbers use `border-white/20`. This is a raw white that bypasses the theme line token.  
Fix: replace with `border-line` and keep `text-muted`.

## Where colour is missing and what object could carry it

**CardSearch result thumbnails**  
Lines 120-129. The card art itself is grayscale. The card object should carry its full art colour.

**CardList and CardViews empty states**  
CardList line 156, CardViews lines 18-20. The missing object is a card. An empty card-shaped frame could carry the board colour or the deck's commander colour identity.

**ImportDialog review and working states**  
Lines 242-245 and 248-318. The list of found or not-found cards shows only text. Tiny card art or set-symbol colour could carry identity. The working step should use a card back or card silhouette.

**MergeDialog changes and conflicts**  
Lines 128-214. The changed and conflicting cards are text only. A small card art thumbnail or a colour-identity dot next to each name would carry the object colour.

**StatsSection loading and analysis placeholders**  
Lines 108, 152 and 178-187. These are text-only panels. The loading card object and the placeholder panel could carry the commander's strand colour.

**AnalysisOverview halftones and rings**  
Lines 77-78, 140 and 214. The cool blue-white hues are not warm. These should use the theme text colour so the charts feel part of the same warm dark surface.

**Bracket circle borders**  
AnalysisBlocks line 66. The inactive bracket circles could use the `--line` token instead of `white/20`.

## Action hierarchy

**CardSearch results**  
Main bar per result: `Commander` lines 158-166, `Maybe` lines 167-176, `Add` lines 177-185.  
Primary: `Add`. It is the only solid accent action.  
Change: make `Commander` and `Maybe` use `btn.secondary` or `btn.quiet`. If the row is tight, move `Commander` and `Maybe` into the card menu.

**ImportDialog edit step**  
Main bar: `Cancel` lines 232-234, `Import` lines 235-237.  
Primary: `Import`.  
Change: use the standard primary and secondary button variants instead of raw `pill` and `press`.

**ImportDialog review step**  
Main bar: `Back` lines 302-304, `Add cards` lines 305-315.  
Primary: `Add cards`.  
Change: same standard variants.

**MergeDialog**  
Main bar: `Bring into ${target}` lines 249-258, `Cancel` lines 259-261.  
Primary: the merge button.  
This screen is already correct.

**CardList rows**  
Main row actions: row click lines 103-107, minus line 137, plus line 140, dots menu line 146.  
Primary: the row itself, which selects or opens the card.  
Plus and minus are quiet icon actions. The dots button opens the menu. No change needed.

**CardViews stacks and gallery**  
Main actions: card click lines 111-117 and 206-211, turn-over icons lines 139-141 and 218-220, dots buttons lines 148-150 and 235-238.  
Primary: the card click, which selects or opens the card.  
Turn-over and dots are secondary glass or quiet controls. No change needed.

**StatsSection failure row**  
Main bar: `Try again` line 118.  
This is the only recovery action in the row but it uses `std("secondary")`.  
Change: make `Try again` `btn.primary`. It is the single next step after a failure.

**CombosBlock**  
Main bar: `Show all` or `Show fewer` lines 325-329.  
Primary: the show-more control is the only action. It should stay quiet or secondary, not become a filled accent button.

## Copy findings

**CardSearch.tsx line 104**  
Exact string: `Searching.`  
Replacement: `Searching for “{query}”…`

**CardSearch.tsx line 106**  
Exact string: `No card matches that name.`  
Replacement: `No card named “{query}” was found. Check the spelling or try part of the name.`

**CardSearch.tsx line 106**  
Exact string: `No token matches that name.`  
Replacement: `No token named “{query}” was found. Check the spelling or try part of the name.`

**CardList.tsx line 156**  
Exact string: `Nothing here yet. Search above to add cards.`  
Replacement: `No cards in this board yet. Search above to add one.`

**CardViews.tsx line 19**  
Exact string: `Nothing here yet. Search above to add cards.`  
Replacement: `No cards in this board yet. Search above to add one.`

**StatsSection.tsx line 108**  
Exact string: `Reading the deck`  
Replacement: `Reading {deckName ?? "the deck"}…`

**StatsSection.tsx line 152**  
Exact string: `Reading the deck.`  
Replacement: `Reading {deckName ?? "the deck"}…`

**MergeDialog.tsx line 112**  
Exact string: `Comparing the two lines.`  
Replacement: `Comparing ${branch.name} with ${target}.`

**MergeDialog.tsx line 69**  
Exact string: `Could not compare the two lines.`  
Replacement: `Could not compare ${branch.name} with ${target}.`

**AnalysisBlocks.tsx line 309**  
Exact string: `No combos found.`  
Replacement: `No combos found in this deck. Add a two-card combo to see it here.`

**AnalysisOverview.tsx line 163**  
Exact string: `Details`  
Replacement: `Show health details`

## What is already good and must stay

The shared button and field standard in `lib/ui.ts`. One primary variant, clear secondary and quiet variants, explicit touch sizes, and the focus ring rule are all strong.

`CardMenu.tsx` focus handling. The menu restores focus to the opener, clamps to the viewport, focuses the first item, and handles Escape correctly.

`CardSearch.tsx` accessibility. It has a live region, arrow-down into results, `literalInput` props, and aria labels that include the card name and destination.

`CardList.tsx` quantity labels. The plus and minus buttons say precisely what they change, such as `One more ${entryName(...)}`.

`CardList.tsx` column keep-with-title logic. The `KEEP_WITH_TITLE` split prevents a group heading from becoming separated from its first rows.

`CardViews.tsx` stack interaction. The first tap raises a buried card, the second tap opens it. The strip-height calculation for the menu button is deliberate and practical.

`ImportDialog.tsx` source handling. It reads pasted links, ignores set codes, understands headings, and merges repeated lines. The file size limit is explicit.

`MergeDialog.tsx` conflict resolution. The unresolved count, radio labels, delete blocker and version note are all clear.

`StatsSection.tsx` methodology copy. The final paragraph names the source of combo data, the bracket rules, and the limits of the estimates.

The token system for card counts, tags and fields keeps data in Fragment Mono and separates data from card names. This must not be replaced by default system fonts.