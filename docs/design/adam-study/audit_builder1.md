## What these screens are

- `VersionTimeline.tsx` (lines 117-718): draws a deck's saved versions as branches on a multiverse timeline. Clicking a dot opens a version; controls collapse branches, pick strand colour, and zoom.
- `ProxyPanel.tsx` (lines 55-707): a dialog for one card's proxy art. The player chooses nickname or reskin, sets lore constraints, generates or refines, approves, reviews history, and saves character designs.
- `Composition.tsx` (lines 284-614): a stats panel that maps each card to one dot in a role-grouped ring, draws combo threads, and shows a hover footnote.

## Slop findings

1. `ProxyPanel.tsx`, lines 468-491 and 517. The code renders three `btn.primary` buttons: Copy prompt at line 469, Approve design at line 481 when confirmed, and Generate again at line 517 inside the reason panel. Two primary buttons can be visible at once. That violates the one-primary-action rule and reads as generated button soup. Fix: make Copy prompt `btn.secondary`, make Approve design `btn.secondary` or a status tag when confirmed, make the reason panel's Generate again `btn.secondary`. Keep the main Generate again, or Generate when empty, as the only `btn.primary`.

2. `VersionTimeline.tsx`, lines 447-528. The controls slot has status text, a text-only Show earlier button inside a `<p>` at lines 449-456, a hand-rolled icon button at lines 460-470, a hand-rolled branch toggle at lines 501-511, and a raw range input at lines 516-525. The code renders a mixed row of custom pills and text actions. From the code this appears as four unrelated controls competing for space. Fix: reduce visible controls to status plus "Show all lines" as a secondary button plus "Show earlier" as a quiet button. Move strand colour and zoom into one popover menu. Use `std()` or `stdIcon()` from `lib/ui` for the remaining buttons.

3. `VersionTimeline.tsx`, lines 401-403. The empty state renders a plain `<p className="py-6 text-muted">`. This is the generic text-only empty state the design direction says to avoid. Fix: render a small card object, such as a card-shaped outline or card back, with the same text inside.

4. `ProxyPanel.tsx`, line 305 versus lines 418, 514, 534, 619, 634. The Tier `select` uses `rounded-xl` while every other text input in the file uses `rounded-full`. All are hand-duplicated classes instead of the `field.md` token from `lib/ui`. From the code the Tier field will look like a rounded rectangle next to pill fields. Fix: replace these `className` strings with `field.md` or `STD_FIELD.md`. Use `literalInput` where the field holds card names or refine text.

5. `ProxyPanel.tsx`, lines 320-366. The No lore and Lore and type only controls are built as `role="switch"` buttons with hand-rolled toggle spans, `h-5 w-9`, `left-[18px]`, and similar. This is a generated settings pattern. From the classes this is a guess about appearance, but it likely reads as two custom toggles rather than standard controls. Fix: extract a small `Switch` component using the shared tokens, or use checkbox inputs styled with `accent-accent-text` and one line of helper text each.

6. `Composition.tsx`, lines 550, 551, 594. Hardcoded `rgba(241,243,255,0.25)`, `rgba(241,243,255,0.5)`, and `rgba(241,243,255,0.8)` draw callout leader lines and the hover ring. These are near-white and will mostly disappear on the light theme. Fix: replace with `var(--line)`, `var(--muted)`, and `var(--accent-text)` for the hover ring.

7. `Composition.tsx`, lines 395-403 and 423-424. Canvas dot drawing hardcodes `rgb(242,242,250)` for land rings and unlit dots. On the light theme this is almost white-on-white. Fix: use `var(--muted)` at matching opacity, or a theme-derived `color-mix` from `--text`.

## Where colour is missing and what object could carry it

- `VersionTimeline.tsx`: The `NodeTip` content at lines 694-716 passes only text and no card image. A version represents a card object. The tooltip should include a small full-colour card thumbnail using the commander art or the version's card art.
- `ProxyPanel.tsx`: The card preview box at line 275 is a flat `bg-surface` when `cardImage` is absent. The object that should carry colour is the card frame. It should show full-colour Scryfall art or a card-back placeholder, never an empty grey panel.
- `Composition.tsx`: The hovered dot ring at line 594 uses white. The one blue action accent is missing from this interaction. The hovered card dot is the object that could carry the accent. Use `var(--accent-text)` for the ring while keeping the strand colour for the dot itself.

## Action hierarchy

VersionTimeline main bar actions:
- "Show only the latest" or "Show the N earlier" (line 452)
- Strand colour picker (line 460)
- "Show all lines" toggle (line 501)
- Zoom range (line 516)

Primary: none in this bar. The primary action is clicking a version dot. If the bar needs a strongest action, "Show all lines" should be the visible secondary when branches are collapsed. Move strand colour and zoom to a menu. Keep "Show earlier" as quiet.

ProxyPanel main action clusters:
- Mode toggle Nickname/Reskin (line 287)
- Generate (line 647)
- Suggest pitches first (line 650)
- Copy prompt (line 469)
- Generate again (line 472)
- Suggest pitches (line 475)
- Approve design (line 483)
- Save to character library (line 488)
- Refine (line 636)
- Discuss first (line 639)
- Check against lore (line 657)

Primary: when there is no current, `Generate` should keep `btn.primary`. When there is a current result, `Generate again` should be the only `btn.primary`. Move Copy prompt, Suggest pitches, and Save to character library into a secondary or quiet group, or an overflow menu. Approve design should be secondary, not primary. When confirmed, render it as a status tag rather than a button. The reason panel's Generate again at line 517 should be `btn.secondary`.

Composition main bar actions:
- ScreenToggle "Combo threads at rest" with options `Combos` and `None` (lines 505-514)

Primary: none. The screen's purpose is reading the diagram, so no bar action should be `btn.primary`. Keep the toggle quiet or secondary, or move it to a settings menu. The card-count text at line 516 is not an action.

## Copy findings

- `VersionTimeline.tsx`, line 680: exact string `public` inside the badge. Replacement: `Public`.
- `ProxyPanel.tsx`, line 677: exact string `This deck has no lore yet, so results will be generic. Add it under Lore.` Replacement: `No deck lore yet. Add lore under Lore to give the proxy a specific look.`
- `Composition.tsx`, line 497: exact string `One slice for each role, one dot for each card, lands as rings. Hover a dot.` Replacement: `Hover a dot to see its role and combos.`

## What is already good and must stay

- `VersionTimeline.tsx`: The branch collapse logic with `COLLAPSE_ABOVE`, `RECENT_VERSIONS`, pinned branches, and session memory (lines 13-24, 72-86, 143-161) is careful and should not be thrown away. The keyboard arrow navigation on dots (lines 645-652) and dark/light strand adaptation (`useDarkTheme`, lines 89-108) are also strong.
- `ProxyPanel.tsx`: The one-click reason list and reason passing into the next attempt (lines 22-23, 123-139) is domain-aware. The `direction()` builder separating premise, character, race, palette, and background (lines 111-121) is good. The privacy notice at lines 280-282 is necessary and plainly worded.
- `Composition.tsx`: The role ordering with commander first, lands as rings, uncategorized fallback, and minimum slice size (lines 148-168, 177-238) is careful data design. The glow `Look` interface and `DEFAULT_LOOK` (lines 25-71) allow tuning without changing rendering code. The narrow-screen list fallback (lines 601-611) is a real accessibility win.