# Eregion design direction
## Diagnosis in five sentences
1. The code strips colour from card art by default, leaving black, white, grey, one blue accent and rare red, which is the direct cause of the owner's "mostly black and white" complaint.
2. High-traffic pages repeat the same neutral pill for every action, filter and metadata item, so hierarchy and Magic identity collapse into a generic dashboard.
3. Empty, loading, sign-in and search states are text-only or grey skeleton blocks with no card object, which matches the AI-sloppish pattern the owner rejects.
4. The landing page has real version data but presents it in a generated SaaS bento with scroll reveals and copied button strings.
5. The owner already owns a distinctive system: blackletter wordmark, dark ground, pill shape, hairline borders, version rail, mono metadata and atmosphere tokens, and the correct fix is to let full-colour card art and mana semantics carry chromatic energy inside that system.

## The idea
Eregion should feel like a Commander player's archive table: a dark warm ground, full-colour card art as the main object, UI chrome like a black sleeve or mat, and one blue action accent. The single organising principle is that colour belongs to the objects, not the furniture. Card art, mana pips, rarity, set markers and deck identity supply chroma. UI neutrals are warm near-black and parchment, never pure black or pure white. The only non-object UI colour is a single Lyons Blue used for focus, primary action and data highlights. Every screen is composed as a real product state with cards on a surface, not as a flat dashboard.

## Colour system

### Dark theme tokens, default

| Token | OKLCH | Hex | Role and rules |
| --- | --- | --- | --- |
| --bg | oklch(0.16 0.008 80) | #12110f | Page ground. Use only as base, never over card art. |
| --surface | oklch(0.21 0.009 80) | #1b1917 | Panels, lists, dialogs. May sit on --bg. |
| --surface-2 | oklch(0.27 0.012 80) | #26231f | Elevated cells, inputs, hover rows. Do not use as page ground. |
| --text | oklch(0.96 0.012 90) | #f2ede3 | Primary text. Use on --bg, --surface, --surface-2. |
| --muted | oklch(0.72 0.025 85) | #b3a692 | Secondary text, captions. Use on --bg, --surface. Never for body copy on light areas. |
| --line | oklch(0.78 0.012 90 / 0.18) | rgba(242,237,227,0.18) | Hairlines, separators, pill borders. Non-text. Do not use as text or focus ring. |
| --accent | oklch(0.58 0.10 235) | #2d6f8f | Single UI accent: primary buttons, focus, active link, selected control. Do not use for mana pips, danger, decorations or gradients. |
| --accent-text | oklch(0.80 0.10 235) | #9ad1eb | Accent text, focus rings, active icons on dark. Do not fill large surfaces. |
| --on-accent | oklch(0.98 0.005 235) | #f2fbff | Text on --accent. Use only on or inside accent fills. |
| --add-bg | oklch(0.80 0.12 155 / 0.14) | rgba(124,199,178,0.14) | Add/count/token-positive tint. Use in small chips, not page surfaces. |
| --add-line | oklch(0.80 0.12 155 / 0.45) | rgba(124,199,178,0.45) | Border for add/count states. Do not use for primary action. |
| --add-text | oklch(0.80 0.12 155) | #9ad1c0 | Add/count text, confirms. Do not replace danger or accent. |
| --danger | oklch(0.66 0.17 30) | #e0765d | Destructive text, icon. Do not use for normal actions. |
| --danger-line | oklch(0.66 0.17 30 / 0.45) | rgba(224,118,93,0.45) | Destructive borders. Do not use as focus. |
| --key-hi | oklch(0.96 0.012 90 / 0.08) | rgba(242,237,227,0.08) | Inset top highlight for matte keys. Do not use as text. |
| --key-shadow | oklch(0.16 0.008 80 / 0.55) | rgba(18,17,15,0.55) | Bottom shadow for matte keys. Keep below 60 percent opacity. |
| --glass-hi | oklch(0.96 0.012 90 / 0.35) | rgba(242,237,227,0.35) | Glass edge highlight. Use only over art or dock. |
| --glass-shadow | oklch(0.16 0.008 80 / 0.25) | rgba(18,17,15,0.25) | Glass shadow. Do not use for text. |
| --mana-white | oklch(0.96 0.02 100) | #f7f3d9 | White mana symbol and identity dot. Do not use as UI background. |
| --mana-blue | oklch(0.66 0.14 250) | #4a9bd9 | Blue mana symbol and identity dot. Do not use for links or buttons. |
| --mana-black | oklch(0.60 0.02 80) | #6f675f | Black mana symbol fill. On dark, always pair with an ash outline or light disc. |
| --mana-red | oklch(0.60 0.19 25) | #e63333 | Red mana symbol and identity dot. Do not replace --danger. |
| --mana-green | oklch(0.64 0.13 150) | #2fa15c | Green mana symbol and identity dot. Do not use for add states. |
| --mana-colourless | oklch(0.78 0.02 80) | #c2bbb1 | Colourless mana and artifact identity. Do not use as muted text. |
| --mana-multi | oklch(0.75 0.11 95) | #d2a94f | Multicolour identity. Do not use as accent. |
| --rarity-common | oklch(0.75 0.02 80) | #beb7ae | Common set marker. Small symbol only. |
| --rarity-uncommon | oklch(0.72 0.10 240) | #9bb7cc | Uncommon set marker. Small symbol only. |
| --rarity-rare | oklch(0.72 0.12 95) | #d0a45f | Rare set marker. Small symbol only. |
| --rarity-mythic | oklch(0.68 0.15 25) | #e0703a | Mythic set marker. Small symbol only. |

Deck identity carries colour through the product as mana pips in the header, content around card frames and the card frame edge. It must never become a full-page paint wash or a palette swap.

### Light theme tokens

| Token | OKLCH | Hex | Role and rules |
| --- | --- | --- | --- |
| --bg | oklch(0.97 0.005 95) | #f4f1e9 | Light page ground. Warm paper, never sterile white. |
| --surface | oklch(0.94 0.008 95) | #ebe7dc | Panels and controls. |
| --surface-2 | oklch(0.90 0.010 95) | #dfdace | Inputs, elevated cells. |
| --text | oklch(0.22 0.01 85) | #24211e | Body text. |
| --muted | oklch(0.44 0.02 85) | #555146 | Secondary text. |
| --line | oklch(0.22 0.01 85 / 0.18) | rgba(36,33,30,0.18) | Hairlines and pill borders. |
| --accent | oklch(0.58 0.10 235) | #2d6f8f | Same solid action accent as dark. |
| --accent-text | oklch(0.47 0.09 235) | #1d5675 | Accent text and focus rings on light. |
| --on-accent | oklch(0.97 0.005 95) | #f4f1e9 | Text on accent fill. |
| --add-bg | oklch(0.50 0.11 155 / 0.12) | rgba(31,112,88,0.12) | Add/count tint. |
| --add-line | oklch(0.50 0.11 155 / 0.40) | rgba(31,112,88,0.40) | Add/count border. |
| --add-text | oklch(0.50 0.11 155) | #1f7058 | Add/count text. |
| --danger | oklch(0.48 0.16 30) | #a63a2e | Destructive text and icon. |
| --danger-line | oklch(0.48 0.16 30 / 0.40) | rgba(166,58,46,0.40) | Destructive border. |
| --key-hi | oklch(0.97 0.005 95 / 0.80) | rgba(244,241,233,0.80) | Inset top highlight. |
| --key-shadow | oklch(0.22 0.01 85 / 0.16) | rgba(36,33,30,0.16) | Bottom shadow, low opacity. |
| --glass-hi | oklch(0.97 0.005 95 / 0.90) | rgba(244,241,233,0.90) | Glass edge highlight over art. |
| --glass-shadow | oklch(0.22 0.01 85 / 0.10) | rgba(36,33,30,0.10) | Glass shadow. |

Mana and rarity tokens stay theme-invariant. In light mode the black mana symbol gains a 1px outline where it needs contrast against --surface.

### Contrast targets and estimates

All estimates are preliminary calculations by hand from token values, not measured rendered pixels. Target: 4.5:1 for normal text, 3:1 for text 24px and larger or 19px bold, 3:1 for UI controls.

Estimated dark text pairings:
- --text on --bg about 13.5:1.
- --text on --surface about 12:1.
- --text on --surface-2 about 10:1.
- --muted on --bg about 6.0:1.
- --muted on --surface about 5.5:1.
- --on-accent on --accent about 5.5:1.
- --accent-text on --bg about 9:1.
- --accent-text on --surface about 8:1.
- --add-text on --bg about 8:1.
- --danger on --bg about 6.3:1.
- --line has estimated contrast around 2.4:1. It is acceptable only as non-text hairline or control edge, never as text.

Estimated light text pairings:
- --text on --bg about 12:1.
- --muted on --bg about 5.2:1.
- --accent-text on --bg about 5.0:1.
- --on-accent on --accent about 5.5:1.
- --add-text on --bg about 5.0:1.
- --danger on --bg about 5.8:1.
- --line estimated around 2.2:1. Non-text only.

Colour alone must never indicate state. W, U, B, R, G and rarity markers always carry shape or label: pip form, symbol, text or outline.

## Typography

Use the three loaded families, no new fonts.

Pirata One. Use only for the wordmark, deck names and public deck titles. Sizes: 48px on desktop, 34px on tablet, 28px on mobile. Weight 400, tracking 0. Stop using Pirata One for generic page titles like Explore, Collection or Settings.

Bricolage Grotesque. Use for all UI text, body, buttons, form labels, card names and section headings. Sizes: 16px/24px body, 14px/20px UI, 13px/18px dense rows. Weights: 400 body, 500 labels, 600 headings, 700 buttons. Do not use weights below 400 at small sizes. Do not letterspace lowercase.

Fragment Mono. Use for version numbers, dates, card counts, prices, set codes, collector numbers, mana values and bracket numbers. Sizes: 12-14px. Weight 400. Stop using IBM Plex Mono alias or mismatched mono. Do not set long sentences in mono.

Type hierarchy must have adjacent levels at least 1.2x apart. Display jumps at least 1.5x. Caps labels may be tracked 5 to 12 percent. Lowercase body text never tracked.

## Shape, depth and texture

Radii. Pills stay 999px for controls. Cards and full-bleed art use 28px. Panels and dialogs use 16px. Nested elements inside a 28px card use 12px. No mixed radii on the same component.

Borders. Hairline borders stay, using --line. Use them to separate rows and outline controls. Stop drawing double borders, heavy rings, or accent borders around every pill.

Shadows. Use the existing key highlight and low shadow for matte controls. Remove any drop shadow at pure black near 50 percent on textless panels. Keep the inset top highlight. No neon accent on black except in the deck visualization and game table where the owner already approved HUD light.

Surfaces. Dark surfaces are warm near-black, not pure black. Add a 2-4 percent grain or .dotted texture to large hero and diagram surfaces, not to dense data rows or forms. Light surfaces stay warm paper.

Imagery. Card art is full colour by default. Hover may scale or brighten but never grayscale. Grayscale is allowed only for ghost or removed cards in compare states, and there use low opacity colour instead of flat grey where possible. Custom card art must pass the object test: specific, painterly or graphic, no AI waxiness, no garbled lettering, no impossible lighting. Card art must stop being grayscale everywhere in the product, including collection thumbnails, because the collection is an inventory of objects.

## Components to rebuild

### KnowWhatYouBuilt
Now: a five-cell generated SaaS analytics grid with ticks and flat bars. Becomes: a version artifact panel with one large full-colour card art plus a dotted grid, a HUD-like outline schematic for the curve, and small mono ticks. Files: frontend/src/components/landing/KnowWhatYouBuilt.tsx, frontend/src/components/landing/landing.css.

### Reveal
Now: a generic IntersectionObserver fade-rise on every section. Becomes: remove it from all sections, or keep only on the primary hero card art with 180-300ms opacity and transform. Files: frontend/src/components/landing/Reveal.tsx, frontend/src/components/landing/landing.css.

### SharedDecks
Now: flat horizontal rows of commander art with a generic lede, "Learn from shared decks." Becomes: full-colour poster strips with visible history edge, owner and version as mono metadata, no generic line. Files: frontend/src/components/landing/SharedDecks.tsx, frontend/src/components/landing/landing.css.

### CompareAnyTwo
Now: a picker plus plain delta bars and a flat stats table. Becomes: a compare desk with card art for in and out, version rail motifs, and stamp-like removal labels. Files: frontend/src/components/landing/CompareAnyTwo.tsx, frontend/src/components/landing/landing.css.

### Dialog
Now: a generic black rounded panel with black backdrop. Becomes: a structured panel with a card back, card art or five-colour edge supplied by context, plus one clear title and one primary action. Files: frontend/src/components/Dialog.tsx and all child dialogs.

### PublicDeckCard
Now: a bordered rounded rectangle with one grey metadata sentence. Becomes: a full-bleed commander art poster, deck name on the art, mana pips visible, small set/version/price in mono. Files: frontend/src/components/PublicDeckCard.tsx, frontend/src/components/Mana.tsx.

### Collection gallery tile and quantity stepper
Now: grayscale rounded thumbnail and generic plus/minus pills. Becomes: a card frame with full-colour art, rarity marker, mana cost, and quantity treated as copies owned. Files: frontend/src/app/collection/page.tsx.

### Mana filter
Now: five mana buttons displayed as grey circles with opacity 0.5 when unselected. Becomes: five tinted pips in their own mana colours. Selected is filled and ringed; unselected keeps a lower-saturation pip but never grey. Files: frontend/src/app/explore/page.tsx, frontend/src/components/Mana.tsx.

### Empty and loading states
Now: text-only empty states and generic grey skeleton bar. Becomes: ghost layout of the real view with one card object, one action, and deck-shaped skeleton or card-back placeholder. Files: frontend/src/app/decks/page.tsx, frontend/src/app/explore/page.tsx, frontend/src/app/collection/page.tsx, plus a new shared EmptyState component.

## Page by page

### Landing
1. Turn card art full colour and remove generic scroll reveal. Let the hero wall carry colour.
2. Rebuild KnowWhatYouBuilt as a HUD version artifact, not a SaaS bento.
3. Replace generic section ledes with concrete deck names, version dates and card counts already in sample.ts.

### Decks list
1. Make New deck the only visually strong primary action. Move Import and Select to quiet actions or a menu.
2. Replace the skeleton and text-only empty state with deck-shaped ghost placeholders and a card object.
3. Keep the responsive grid but give DeckTile a version count and identity pips rather than grey text.

### Deck editor
1. Full-colour card art at rest, with hover inspection and no grayscale. (Inferred: no source was provided for this page.)
2. Show deck identity as mana pips, not plain WUBR text, in editor header and side panels.
3. Attach the version rail motif to the save/diff area so the editor reads as versioned, not as one flat list. (Inferred.)

### Explore
1. Five mana buttons appear as coloured pips, not grey disabled circles.
2. PublicDeckCard becomes a full-bleed poster with pips and visible art.
3. Filter and sort controls are grouped by function, with distinct label and select treatments rather than three identical pills.

### Public deck
1. Collapse the eight equal actions into one primary Copy and a quieter menu.
2. Break metadata out of neutral pills: author and version in mono, identity as pips, bracket as its own marker.
3. View control should read as a card/library switch, selected state using text or icon, not a generic dark pill.

### Collection
1. Turn collection thumbnails full colour and card-shaped.
2. Rarity and set markers appear on tiles, not only text below.
3. Quantity steppers are reframed as copies owned with a small pile edge, not generic plus/minus.

### Sign-in
1. Add one product object: a commander cutout or card back behind the form at low opacity.
2. Button label names the mode: Create account or Sign in. Stop using "Working".
3. Reduce generic alert styling to a quiet danger line with clear text, no heavy red box.

### Play lobby and table
1. Use a warm dark ground with custom playmat and card art, not pure black. (Inferred: no source was provided.)
2. Let commander and mana colours carry atmosphere. Keep the UI chrome dark and low chroma over the table. (Inferred.)
3. Motion limited to 300ms and transform/opacity only. No bounce, no scale from 0. (Inferred.)

## Slop removal list

1. Grayscale card art default. Fix: remove grayscale filter from .art and collection thumbnails. Files: frontend/src/app/globals.css, frontend/src/app/collection/page.tsx.
2. Text-only empty states in decks, explore, collection. Fix: build ghost layout with one card object and one action. Files: the three pages.
3. Generic grey skeleton in decks list. Fix: replace with deck-shaped or card-shaped placeholders. File: frontend/src/app/decks/page.tsx.
4. Pill overload across filters, metadata, actions and view controls. Fix: assign one primary action, rest quiet or menu. Files: lib/ui.ts, explore, public deck, collection.
5. Five mana filter buttons greyed by default. Fix: render each mana symbol in its own colour with selected ring. Files: explore page, Mana.tsx.
6. PublicDeckCard metadata in one grey sentence. Fix: split owner, version, count, price, identity into typed icons and mono labels. File: PublicDeckCard.tsx.
7. Public deck action row with up to eight equal buttons. Fix: one primary, one menu, no more than three visible actions. File: app/explore/[id]/page.tsx.
8. Collection thumbnails grayscale with generic stepper. Fix: card frame, full colour, rarity marker, copies-owned control. File: app/collection/page.tsx.
9. Dialog as generic black rounded panel. Fix: context objects, title, consistent content area. File: components/Dialog.tsx.
10. Sign-in bare centered form. Fix: one commander object at low opacity, three fields, mode-specific button label. File: components/AuthForm.tsx.
11. KnowWhatYouBuilt as SaaS bento. Fix: HUD version artifact with card art and dotted grid. File: KnowWhatYouBuilt.tsx.
12. Generic scroll reveal on every landing section. Fix: remove or limit to hero. File: Reveal.tsx.
13. SharedDecks flat rows with generic lede. Fix: poster strips with history edge and specific copy. File: SharedDecks.tsx.
14. CompareAnyTwo plain delta bars. Fix: card art plus stamps and version rail motifs. File: CompareAnyTwo.tsx.
15. Repeated heading plus lede cadence on every landing section. Fix: vary layout and use concrete data in section openers. File: app/page.tsx.
16. Copied CTA and pill strings ignoring lib/ui.ts. Fix: use btn exports. Files: app/page.tsx, StoryHero.tsx, SharedDecks.tsx, lib/ui.ts.
17. Primary buttons only a fill colour away from quiet actions. Fix: make primary accent consistently, reduce visual weight of secondary, use one accent per screen. Files: lib/ui.ts, pages.
18. Public deck metadata and bracket rendered as identical grey capsules. Fix: split into data text, pips, bracket marker. Files: public deck page, BracketPill.tsx.
19. Explore selects all neutral pills of different function. Fix: label each group and use select styling that separates filter from sort from price. File: app/explore/page.tsx.
20. Busy and loading copy "Loading", "Working", "Show more". Fix: use specific strings: Opening shared decks, Signing in, Creating account. Files: pages.
21. Light theme token block duplicated and unused tokens. Fix: single theme block, remove or wire --radius-card, --sel-l, --sel-c. File: globals.css.
22. Fragment Mono vs saved IBM Plex Mono mismatch. Fix: choose Fragment Mono and remove stale note. File: app/layout.tsx.

## Copy rules

1. Name the object or next state, not the category. Before: "Want ideas first? Browse decks other players shared." After: "Not sure what to build? Browse shared decks."
2. Busy states name the current action. Before: "Working." After: "Signing in." or "Creating account."
3. Errors say who failed and what to try once. Before: "Could not load your decks." After: "Eregion could not read your decks. Try again."
4. Empty states describe the next real action. Before: "No decks yet. Press New deck, name it, then add cards and save your first version." After: "No decks yet. New deck opens an empty slate. Name it, add a commander, then save your first version."
5. Search and filter misses point to the controls. Before: "No public decks match. Try clearing the search or the filters." After: "Nothing public matches. Clear the search or try a different colour."
6. Loading copy is specific. Before: "Loading decks." After: "Opening shared decks."
7. Metadata never becomes a long grey sentence. Before: "by {owner}, v{version}, {cardCount} cards, {price}, {colorIdentity}." After: owner in mono, version in mono, price in mono, identity as pips.
8. Do not ask unless the action is the point. Before: "Want ideas first?" After: "Browse shared decks."
9. Avoid brand-trying words like supercharge, seamless, all-in-one, elevate. If a string sounds like a marketing cliché, replace it with the real product noun.
10. Keep button labels as next step, not value claim. Before: "Learn more." After: "Open a shared deck." or "Save deck."

## What stays

- Pirata One blackletter wordmark.
- Dark theme as default.
- Pill buttons and hairline borders.
- Version history and version rail.
- Fragment Mono metadata texture.
- --atm atmosphere system, .dotted, .art-clip.
- Hover inspection of cards showing name, type, mana value, artist.
- Undo-before-confirm interaction and reduced-motion support.

## Order of work

1. Turn colour on and clean the token layer. Ship full-colour art, combine light blocks, remove dead tokens. Judge by looking: no grey card art at rest anywhere in dark or light.
2. Rebuild the highest-visibility objects: PublicDeckCard, empty states, skeletons, sign-in object edge. Judge by looking: every empty state shows a card object; no text-only empty state.
3. Rebuild controls and action hierarchy: standard buttons, menus, selects, dialogs, mana filters. Judge by looking: each screen has one clear primary action; metadata no longer forms a row of identical pills.
4. Rebuild landing rhythm: remove generic Reveal, replace KnowWhatYouBuilt bento, untemplate section copy. Judge by looking: no two adjacent sections share the same heading lede rhythm; one strong data visualization.
5. Fix copy, font mismatch, dead styles and Oakfrogs trial. Judge by looking: no "Working", "Show more" or generic "Learn from shared decks" phrases remain in source; style inventory shows no unused tokens.

## Open questions for the owner

1. Keep Lyons Blue as the UI accent, or try the Oakfrogs accent as the new default?
2. Should card art be full colour for every user, or full colour with a user setting for a muted table mode?
3. Should Pirata One be limited to wordmark and deck names, or also generic page titles?
4. Which card frame language for collection tiles: a minimal Magic-style frame with set and rarity, or a neutral printed card with set code only?
5. For the play table, is material and texture the first pass, or lighting and performance?
6. Are the custom card art library images ready for use as empty-state and sign-in objects, or should the app start with classic card backs only?