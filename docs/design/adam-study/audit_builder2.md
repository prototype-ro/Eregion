## What these screens are

- LoreDialog.tsx: modal for AI-generated commander lore. Left side is a chat with prompt suggestions; right side shows read-only lore sections with advanced editing below.
- AdvancedSearch.tsx: modal card search over Scryfall. Filter form and raw query on the left, list or gallery results on the right.
- StrandLayer.tsx: WebGL layer under the version timeline. It draws glowing strands, a lit dot grid, and a cursor spotlight in the commander art colour.
- VersionActions.tsx: actions for the open version on the timeline. Compare, variant, merge, restore, publish, delete, and help live here.
- ProxiesSection.tsx: proxy generation setup for a deck. Midjourney parameters, deck memory, and batch generation over selected cards.

## Slop findings

1. VersionActions.tsx:55, 182, 186, 192. The main bar renders Try a variant, Compare, and Bring into main deck with one local `button` class. Each button is the same `pill` with `border-ink` and no hierarchy. This reads as generated because every control was assigned the same weight. Fix: delete the local `button` constant and use `btn.secondary` for Compare and Bring into main deck. If one action must lead, give it `btn.primary`; otherwise do not invent a primary. Delete confirmation at line 275 also uses raw classes instead of `btn.dangerSolid`.

2. ProxiesSection.tsx:152, 178, 289. Three buttons render as primary: Save, Save rules, Generate selected. Three solid accent buttons on one screen means no single task leads. This is a common generated-template pattern where each subcard saves itself independently. Fix: keep Generate selected as the only `btn.primary`. Change Save at line 152 and Save rules at line 178 to `btn.secondary`.

3. LoreDialog.tsx:231-291, 299-405. The right column renders read-only Cosmology, Groups, Tales, Colours, and Characters cards. Advanced editing then renders a second set of the same five sections at lines 299, 324, 352, 357, and 374. When advanced is open, two Cosmology headings and two Groups headings are visible. This reads as a generated read view plus separate edit form. Fix: keep one card per section. Advanced editing should reveal fields inside the existing section cards, not create a second list.

4. AdvancedSearch.tsx:319, 320. The pre-search state renders only text: `Pick a few filters and search. Results can be added to the deck from here.` The empty result state also renders only text: `No card matches those filters.` No card object is present. This reads as a generic empty state. Fix: show a blank card frame for the pre-search state and a blank card frame with the result text under it for the no-match state.

5. ProxiesSection.tsx:315-324. The card list renders as rows of checkbox, card name, and status text. No card frame or art is present. This reads as a generated CSV-style list. Fix: give each row a 40 by 56 card frame with the card name or art crop in it, matching the row object.

6. ProxiesSection.tsx:149, 168, 175, 223, 285. Inputs and selects use hand-written class strings instead of the shared `field` standard. The rendered controls are close to the standard but may miss the touch size, chevron, or focus ring details. This is generated code copied from component to component. Fix: use `field.md` for inputs and selects, `btn.secondary` for Add lesson, and the existing shared button styles.

## Where colour is missing and what object could carry it

- LoreDialog.tsx:273-275. Signature colours are plain monochrome pills with `{c.faction} · {c.color}`. The colour object should carry colour: add a small swatch before the faction label. Use WUBRG mana colour if `c.color` matches one; otherwise use `accent-text` for unknown text.
- AdvancedSearch.tsx:241-248. Rarity filter buttons use only `border-line` and `text-muted`. The rarity objects should carry their own rarity colour: common, uncommon, rare, and mythic as text or a small dot, with the selected state using that colour.
- ProxiesSection.tsx:315-324. Card rows carry no art colour. A 40 by 56 art thumbnail or card frame would carry the object colour into an otherwise neutral list.
- VersionActions.tsx:158-205. The main bar has no accent object. If one action is chosen as primary, that button should carry the accent. The active Try a variant state already uses accent only on border and text at line 180.
- StrandLayer.tsx: no missing colour. The strand colour, tint, and light/ink modes are already carried by the shader and `color` prop.

## Action hierarchy

### LoreDialog.tsx

Main actions: Save lore primary. Send secondary. Advanced editing quiet. Add group, Add colour, Add character secondary inside advanced editing. Remove and move actions quiet.

Primary: Save lore.

Move to a menu: none. Do not add a menu here.

### AdvancedSearch.tsx

Main bar actions: Search primary. Edit list secondary. Clear quiet. Show more secondary. List/gallery toggle quiet segmented. Per result: Add primary, Maybe secondary, Commander quiet.

Primary: Search.

Move to a menu: Edit list is the only candidate if top space is tight. Otherwise keep it secondary, but it must not look equal to Search.

### VersionActions.tsx

Main bar actions: Try a variant, Compare, Bring into main deck, More. Delete confirmation has Delete version and Keep it. Help is a quiet toggle below the bar.

Primary: none in this file. The screen-level primary is Save new version, which is outside this component. This bar should be secondary and quiet.

Move to a menu: More already contains Edit note, Show on Explore, Restore as latest, Manage variants, Replace version, Delete version. Move How versions work into a help icon or footer link rather than a bar action.

### ProxiesSection.tsx

Main actions: Generate selected primary. Save and Save rules secondary. Add lesson secondary. Select cards without a proxy secondary. Cancel quiet.

Primary: Generate selected.

Move to a menu: none.

### StrandLayer.tsx

No actions.

## Copy findings

| File:line | Exact string | Replacement |
|---|---|---|
| LoreDialog.tsx:234 | `Nothing drafted yet.` | `No cosmology yet. Ask the AI to draft the opening setting, or open Advanced editing.` |
| LoreDialog.tsx:255 | `Nothing drafted yet.` | `No groups yet. Ask the AI for factions, or add a group under Advanced editing.` |
| LoreDialog.tsx:265 | `Nothing drafted yet.` | `No tales yet. Ask the AI for a myth, or add one under Advanced editing.` |
| LoreDialog.tsx:277 | `No colours locked yet.` | `No signature colours yet. Open Advanced editing to lock a faction colour.` |
| LoreDialog.tsx:289 | `No named characters yet.` | `No named characters yet. Open Advanced editing to add one.` |
| AdvancedSearch.tsx:319 | `Pick a few filters and search. Results can be added to the deck from here.` | `No search yet. Set a card name or one filter, then Search.` |
| AdvancedSearch.tsx:320 | `No card matches those filters.` | `No card matches those filters. Remove a filter or edit the search syntax.` |
| VersionActions.tsx:323 | `Compare shows what changed between any two versions, cards and numbers.` | `Compare shows what changed between any two versions: card changes and quantities.` |
| ProxiesSection.tsx:214 | `None yet. After a refine that fixes a render, the card panel offers to save the fix here.` | `No lessons yet. After you accept a corrected render, the card panel offers to save the fix here.` |
| ProxiesSection.tsx:242 | `Reasons that keep coming back when you turn results down` | `Repeated reasons when you turn results down` |

## What is already good and must stay

- StrandLayer.tsx performance and fallback: WebGL2 capability check, reduced-motion calm state, pixel budget, IntersectionObserver, and offscreen line maps.
- AdvancedSearch.tsx:34-42. Add button derives its colour from the commander art strand and checks lightness for readable text.
- AdvancedSearch.tsx:408-412. Gallery actions stay visible under coarse pointers and keyboard focus; hover-only behaviour is deliberate.
- VersionActions.tsx:70-87. The More menu closes on outside click, Escape, and returns focus to the trigger.
- LoreDialog.tsx:194-205. AI chat history has clear user and assistant sides, with thinking state shown during send.
- VersionActions.tsx:300-335. Help text names each action and explains its consequence, including version replacement and deletion.