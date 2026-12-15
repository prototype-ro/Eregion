## What these screens are (two lines each)

- **BranchActions.tsx** — A compact menu for one deck variant: rename, merge, compare and delete. Used in both the timeline menu and the Branches list.
- **BackdropDialog.tsx** — Lets the owner choose the art behind the deck header. Offers commander art, four random cards, or search by card name.
- **PrintingPicker.tsx** — Shows every paper printing for a card, newest first, plus custom art. Picking one changes the art for that line.
- **NodeTip.tsx** — Animated tooltip for a version dot. A small card springs from the dot using composited transforms.
- **stats/screen.tsx** — Shared dark panel system for the statistics screens. Defines the ink, muted, copper and screen background tokens.
- **CardHistoryDialog.tsx** — Shows which saved versions contained a card, across branches, and what changed version by version.
- **VisibilityDialog.tsx** — Chooses private or public, which saved version is published, and whether public history is shown.
- **HalftoneCurve.tsx** — Draws the mana curve as halftone dots in the composition glow. Lands sit below as hollow rings.
- **CardPeek.tsx** — Full card detail dialog: image, mana cost, oracle text, price, printing, rarity, tags and actions.
- **ColourEclipses.tsx** — One halftone disc per colour. The disc shows pip demand, the ring shows mana sources.
- **BranchesDialog.tsx** — Lists every branch on one line. The three-dot button opens BranchActions for that branch.
- **RenderFeedback.tsx** — Uploads a Midjourney render and shows the engine diagnosis and corrected prompt.
- **RecentChanges.tsx** — Lists newest saved versions as rows with note, change counts and date. Stands in for the version dots on small screens.
- **TagEditor.tsx** — Adds and removes custom tags for one card, with suggestions from other cards in the deck.
- **PromptParts.tsx** — Edits the proxy prompt as separate Design, Pose, Setting, Light, Palette and Camera parts.
- **PalettePicker.tsx** — Picks up to three palette colours and a background colour for the proxy prompt.
- **CardFaces.tsx** — Flips a two-faced card between front and back, with reduced-motion support.
- **CommandDock.tsx** — Fixed bottom bar for search, views, Display options and Save on the deck page.
- **CardPreview.tsx** — Side preview of the hovered card: image, name, type, price and set/rarity.
- **BranchMenu.tsx** — Portal menu for one branch, anchored under the branch name on the timeline.
- **SideBoards.tsx** — Collapsible boards beside the hundred: maybeboard, considering and tokens.
- **DescriptionDialog.tsx** — Edits the plain-text public deck description, with a character count.

## Slop findings

### 1. `press` accent buttons in CardPeek and TagEditor look like hallucinated leftovers

- **File:** `src/components/builder/CardPeek.tsx`, lines **116-118**
- **File:** `src/components/builder/TagEditor.tsx`, lines **108-110**
- **What the code renders:** A solid accent button with `className="press ... bg-accent text-on-accent"` labelled `Close` or `Done`.
- **Why it reads as generated/generic:** The shown button standard is `btn.primary`, `btn.secondary`, `btn.quiet`, etc. There is no `press` token in `lib/ui` or `globals.css`. This is a guess about appearance, but if `press` is undefined these buttons still get `bg-accent` and look like primary actions while ignoring the standard.
- **Fix:** In CardPeek, use `btn.secondary` for `Close` and make `Change printing` the primary action. In TagEditor, keep `Add` as `btn.large.primary` and make `Done` `btn.secondary` or `btn.quiet`. Remove `press`.

### 2. BackdropDialog loading and empty states are plain text, not card objects

- **File:** `src/components/builder/BackdropDialog.tsx`, lines **152-164**
- **What the code renders:** `Searching` when searching, `No card has that name.` when empty, `Finding card art` while shuffling.
- **Why it reads as generated:** The design direction says empty and loading states show a card object. These are stranded words.
- **Fix:** Render a card-shaped skeleton for loading: an `aspect-[4/3]` rounded frame with an art block and a name line. For empty search, show a faded card frame with the query text on the name line.

### 3. CardPeek has a row of duplicate outline pills plus an accent Close

- **File:** `src/components/builder/CardPeek.tsx`, lines **96-119**
- **What the code renders:** `Change printing` and `More options` both use `pill ... border-ink`, then `Close` uses a solid accent button.
- **Why it reads as generated:** Two identical outline controls in the same row plus a different solid control. It violates the single primary rule and the no-identical-pills rule.
- **Fix:** Make `Change printing` the primary `btn.primary`. Move `More options` into a kebab or ellipsis button beside it. Make `Close` `btn.secondary` or `btn.quiet`.

### 4. PalettePicker renders two stacked rows of nearly identical pills

- **File:** `src/components/builder/proxy/PalettePicker.tsx`, lines **32-52** and **58-72**
- **What the code renders:** Preset buttons and swatch buttons both use small `rounded-full border` pills with one or more dots plus text. Active state is only a border/ink change.
- **Why it reads as generated:** This is the exact row-of-identical-pills pattern the design direction forbids. The two groups do different things but share one shape.
- **Fix:** Separate them visually. Presets should read as small art-direction cards with a row of colour dots and the preset name below. Swatches should read as colour chips with the name secondary, or dot-only buttons with `aria-label`.

### 5. TagEditor remove button uses a literal `x`

- **File:** `src/components/builder/TagEditor.tsx`, lines **59-61**
- **What the code renders:** A button containing the character `x`.
- **Why it reads as generated:** A raw letter is not an icon. It will not align the same across fonts and reads like placeholder text.
- **Fix:** Import `X` from `@phosphor-icons/react`, render `<X size={14} aria-hidden />`, keep `aria-label`.

### 6. Raw form control strings are repeated instead of using `field`

- **File:** `src/components/builder/BranchActions.tsx`, line **109**
- **File:** `src/components/builder/PrintingPicker.tsx`, line **81**
- **File:** `src/components/builder/proxy/RenderFeedback.tsx`, line **95**
- **File:** `src/components/builder/proxy/PromptParts.tsx`, line **66**
- **File:** `src/components/builder/proxy/PalettePicker.tsx`, line **81**
- **What the code renders:** Five inputs/selects with hand-written `rounded-full` or `rounded-xl`, slightly different heights and text sizes.
- **Why it reads as generated:** The shared standard exists (`STD_FIELD`, `field.md`, `field.lg`) but these files bypass it. The visual inconsistency is a guess from code, but the radius difference is real in classes: PalettePicker uses `rounded-xl`, the others use `rounded-full`.
- **Fix:** Import `field` and use `field.md` or `field.lg`. Keep only width overrides. This also restores the shared focus behaviour.

### 7. PrintingPicker and CardHistory close/show-more buttons bypass the button standard

- **File:** `src/components/builder/PrintingPicker.tsx`, lines **136-142** and **146-149**
- **File:** `src/components/builder/CardHistoryDialog.tsx`, lines **120-122**
- **What the code renders:** More pill buttons with raw `border border-ink` or `border-line`.
- **Why it reads as generated:** These are secondary actions styled by hand instead of using `btn.secondary`. The result is another family of pill controls outside the standard.
- **Fix:** Use `btn.secondary` for `Close` and `Show more`. If `Show more` is low stakes, use `btn.quiet`.

### 8. CardHistoryDialog helper copy assumes a mouse pointer

- **File:** `src/components/builder/CardHistoryDialog.tsx`, line **106**
- **What the code renders:** `Filled: the card is in that version (point at it for the number of copies). Outlined: it is not.`
- **Why it reads as generated:** The phrase "point at it" is desktop-only. Touch users have no pointer.
- **Fix:** Replace with `Filled: card is in that version. Hover or tap for copy count. Outlined: it is not.`

## Where colour is missing and what object could carry it

- **CardPeek.tsx, lines 84-86** — Rarity is rendered as plain capitalized text with no colour. The object is the rarity value. Use the standard MTG rarity colours: common grey/white, uncommon silver, rare gold, mythic orange/red. A small pip before the rarity text would be enough.
- **CardPreview.tsx, lines 52-54** — Rarity is printed inline after set code with no colour. Same fix: put a rarity pip or coloured rarity text on that line.
- **BackdropDialog.tsx, lines 152-164** — The loading and empty state has no card object, so there is no object to carry colour. Once those states are replaced with card-shaped skeletons, the art area can carry the neutral frame and the selected state can keep `ring-accent-text`.
- The art-facing screens, **PrintingPicker** and **BackdropDialog**, already let card art carry colour. The stats screens, **HalftoneCurve** and **ColourEclipses**, already carry colour through mana colours and copper. Keep those.

## Action hierarchy

| Screen | Actions in main bar | Primary | Move to menu |
|---|---:|---|---|
| BranchActions | Rename form: Save. Delete form: Delete variant, Keep it. Menu: Rename, Bring into, Update from, Compare, Delete variant | Rename form: Save. Delete form: Delete variant as danger | Already a menu. No extra moves |
| BackdropDialog | Bottom: Close. Section: Shuffle | None; choosing an art tile commits immediately | None |
| PrintingPicker | Bottom: Show more, Close. Top: sort, direction | None; choosing a printing commits immediately | Sort direction can stay beside sort |
| NodeTip | None | None | None |
| stats/screen | ScreenToggle | None | None |
| CardHistoryDialog | Bottom: Close. Event rows: Open vX | None | None; Open vX is already per event |
| VisibilityDialog | Save, Cancel | Save | None |
| HalftoneCurve | None | None | None |
| CardPeek | Change printing, More options, Close | Change printing | More options |
| ColourEclipses | None | None | None |
| BranchesDialog | Per-row DotsThree, bottom Done | None | Branch actions are already behind DotsThree |
| RenderFeedback | Upload render, Save lesson | Upload render | None |
| RecentChanges | Version rows, Show all | None | None |
| TagEditor | Add, Done | Add | None |
| PromptParts | Bottom: Save edits, Undo edits. Per part: Rewrite | Save edits | None |
| PalettePicker | Clear, preset buttons, swatch buttons | None | None |
| CardFaces | Turn over | None | None |
| CommandDock | Search, views, Display, save | Save | Display already opens a popover menu |
| CardPreview | None | None | None |
| BranchMenu | BranchActions inside | Same as BranchActions | Already a menu |
| SideBoards | Board toggles, per-board add/search | Add to board | None |
| DescriptionDialog | Save, Cancel | Save | None |

## Copy findings

| Exact string | Line | Replacement |
|---|---:|---|
| `Searching` | BackdropDialog.tsx, 154 | Card skeleton with visually hidden text `Searching card art` |
| `No card has that name.` | BackdropDialog.tsx, 156 | `No card named “{query.trim()}”.` |
| `Finding card art` | BackdropDialog.tsx, 161 | Card skeleton with visually hidden text `Finding card art` |
| `Reading the history.` | CardHistoryDialog.tsx, 62 | Card-shaped skeleton with `Reading {line.name}’s history…` |
| `Filled: the card is in that version (point at it for the number of copies). Outlined: it is not.` | CardHistoryDialog.tsx, 106 | `Filled: card is in that version. Hover or tap for copy count. Outlined: it is not.` |
| `Unknown` | CardPeek.tsx, 85 | `Rarity unknown` |
| `No tags yet.` | TagEditor.tsx, 55 | `No tags on {line.name} yet.` |
| `Loading printings` | PrintingPicker.tsx, 72 | `Loading printings for {line.name}…` |
| `No other printings were found for this card.` | PrintingPicker.tsx, 99 | `No other printings for {line.name}.` |
| `Rewrite with AI` | PromptParts.tsx, 47 | `Rewrite part` |
| `Something went wrong.` | BranchActions.tsx, 75 | `Could not save. The deck was not changed.` |

## What is already good and must stay

- The token system in `globals.css` and the button/field standards in `lib/ui`: primary, secondary, quiet, danger, glass, and touch sizes. Keep this as the only button vocabulary.
- The dark/light theme handling and the `input:focus-visible` ring rule. It gives every field a consistent keyboard focus without touching components.
- `VisibilityDialog` has the correct single primary action: Save primary, Cancel secondary.
- `DescriptionDialog` has Save primary, Cancel secondary, a specific placeholder, and a character count.
- `CardFaces` respects reduced motion, hides the wrong face from screen readers, and stops propagation on the tile turn-over button.
- `NodeTip` uses composited Web Animations, layers transform/opacity, and degrades to instant display under reduced motion.
- `stats/screen` gives panels a consistent dark surface in both themes, with proper aria-labelledby and accessible SVG figures.
- `BranchActions` precomputes deletion blockers before showing the menu, so the user sees the rule before the click.
- `BranchMenu` clamps to the viewport, closes on scroll/resize, and returns focus to the anchor on Escape.
- `CommandDock` uses `inert={!shown}` and keeps Display inside a popover instead of crowding the bar.