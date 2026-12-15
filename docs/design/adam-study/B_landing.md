## The system as it stands (tokens, palette roles, type, radii, spacing, themes: what the code defines)

I cannot see screenshots. I also do not have `components/landing/landing.css`, `sample.ts`, `lib/ui.ts`, or the `/dev/palette` candidate source. I only know what the provided code and notes show.

Dark tokens, the default:

- `--bg: #0a0a0a`
- `--surface: #141414`
- `--surface-2: #1c1c1c`
- `--text: #f2f2f0`
- `--muted: #a3a3a0`
- `--line: rgba(242, 242, 240, 0.14)`
- Accent family: `--accent: #0b4e66`, `--accent-text: #5db1cf`, `--on-accent: #f2f2f0`
- Add aliases: `--add-bg`, `--add-line`, `--add-text` are the same blue tint family
- Danger: `--danger: #e5787a`, `--danger-line: rgba(229, 120, 122, 0.45)`
- Shadow and highlight tokens: `--key-hi`, `--key-shadow`, `--glass-hi`, `--glass-shadow`

Light tokens are defined in two identical blocks: one under `@media (prefers-color-scheme: light)` and one under `:root[data-theme="light"]`. Light backgrounds are warm near-white greys. The accent becomes `#0b4e66` as text, and danger becomes `#a8322f`.

Oakfrogs is available through `:root[data-palette="oakfrogs"]` but is not the default. It introduces a blue-violet accent, sage green add colours, and a muted green-grey ground.

Tailwind maps these tokens in `@theme inline` as `bg`, `surface`, `surface-2`, `ink`, `muted`, `line`, `accent`, `accent-text`, `on-accent`, the `add-*` group, `danger`, and `danger-line`.

Type is defined by loaded fonts in `app/layout.tsx`:

- Display: Pirata One, used for the wordmark and, by class name, landing section titles
- Sans: Bricolage Grotesque, the body default
- Mono: Fragment Mono, used for counts, dates, mana values, version metadata, and chart labels

Radius is sparse. There is one radius token, `--radius-card: 28px`. Controls use `rounded-full` pills. Menus and buried controls are not visible in this source slice.

Spacing is fluid. `.shell` caps the page at 2200px with side padding clamped between 20px and 80px. Card groups use CSS columns. Buttons in the shown landing components use `min-h-11`, corresponding to the 44px touch/large size from the saved UI standard.

Themes exist for dark, light, and a dev-only Oakfrogs palette. A `data-theme` attribute is applied before first paint.

A major default is encoded in globals.css: `.art` applies `filter: grayscale(1) contrast(1.1)` to card art. `StoryHero.tsx` uses its own grayscale system rather than `.art`.

## Why it reads as black and white (count the hues, where colour is allowed to appear, what the accent is used for)

The default palette has exactly two chromatic hue families:

1. Cyan-blue: `#0b4e66`, `#5db1cf`, and the `add-*` translucent versions of `#5db1cf`
2. Red: `#e5787a` in dark, `#a8322f` in light

Every other colour in the default theme is neutral: near-black, near-white, grey, and translucent black or white lines. If Oakfrogs is toggled on, it adds blue-violet and sage, but it is not the default and not in normal use.

Colour is permitted only in small roles:

- Primary buttons use `bg-accent`
- Active nav links use `border-accent-text`
- Focus rings use `--accent-text`
- Footer links use `text-accent-text`
- Dangerous or destructive actions use `--danger`
- `StoryHero` uses `--accent-text` for rings and `--danger` for leaving cards

Card art is the largest possible colour source on the page, but it is actively desaturated at rest. `.art` is grayscale by default. `StoryHero` renders `LOOK.wall` with `g: 0.28`, which paints a grey layer over colour, and `LOOK.plain` with `g: 1`, which is full grayscale with a `0.38` black veil. Most cards in the chart therefore read as grey.

So the screen is mostly black, white, grey, one blue accent, and rare red. The user's complaint is supported by the code.

## Slop findings (each: file and line or class, what it is, why it reads as generic or machine-made, how sure you are)

1. `frontend/src/components/landing/KnowWhatYouBuilt.tsx`, classes `.bento`, `.cell`, `.c-bracket`, `.c-feel`, `.c-speed`, `.c-keep`, `.c-combo`, `.ticks`, `.bars`, `.duo`

   What it is: a five-cell analytics grid with a big stat, tick row, bar chart, percentage card, and combo card pair.

   Why it is slop: this is a standard generated SaaS landing bento. The visual vocabulary is tiny metric cells, plain tick bars, and flat rectangles. Nothing about it looks like Magic cards, a deck, or a physical object. The engine output may be real, but the visual treatment is machine-default.

   How sure: high.

2. `frontend/src/components/landing/Reveal.tsx`, classes `.reveal`, `in`, `waiting`

   What it is: an IntersectionObserver wrapper that fades and rises each section into place.

   Why it is slop: this is the most common template scroll reveal. It is unrelated to the data and does not reinforce the version-history idea.

   How sure: high.

3. `frontend/src/components/landing/SharedDecks.tsx`, classes `.strips`, `.strip`, `.shared-foot`

   What it is: flat horizontal rows of commander art with name, commander, version, and bracket. The row opens on pointer or focus.

   Why it is slop: it is a standard card-app row with a generic lede, "Learn from shared decks." The code gives no edge metadata, no rail, no visual connection to the version system. It sits on the page as a simple list.

   How sure: medium.

4. `frontend/src/components/landing/CompareAnyTwo.tsx`, classes `.dcurve`, `.dstats`, `.seg`, `.arts`

   What it is: a version picker plus a delta bar chart, in/out lists, and a stats table.

   Why it is slop: the information is useful, but the bars and stat table are plain CSS rectangles. It reads as a generic diff widget, not as a crafted data object.

   How sure: medium.

5. `frontend/src/app/page.tsx`, repeated `section.sec`, `h2.title`, `p.lede`

   What it is: every landing section follows the same heading plus lede plus component cadence.

   Why it is slop: the identical rhythm makes the page feel like generated sections rather than built ones. The headings are all short category labels.

   How sure: medium.

6. `frontend/src/app/page.tsx`, `frontend/src/components/landing/StoryHero.tsx`, `frontend/src/components/landing/SharedDecks.tsx`

   What it is: the CTA and secondary button are written as long copied utility stacks, for example `press inline-flex min-h-11 items-center whitespace-nowrap rounded-full bg-accent px-7 text-base font-bold text-on-accent`.

   Why it is slop: the notes say the project adopted `lib/ui.ts` as the button standard, but these landing files ignore it and paste the same long class strings. This is exactly the hand-written pill problem the standard was meant to remove.

   How sure: high for code, medium for visible slop.

## What is genuinely distinctive and should be kept

- `StoryHero.tsx`: the wall of real card art collapsing into a mana curve, driven by individual versions.
- The version rail with branch and merge edges. This is uncommon and on-theme.
- The hover inspection: pointing at a tile shows the card name, type, mana value, and artist.
- Mono metadata as texture: version numbers, dates, card counts, mana curves. This fits the owner's taste for small technical data.
- The `--atm` atmosphere system in globals.css. It allows commander art to tint borders and glows, and it is currently underused.
- `.dotted` and `.art-clip`. They are quiet, useful surfaces for diagrams and backdrops.
- The Pirata One wordmark. It gives the product a non-generic mark.
- The reduced-motion branches in `StoryHero` and `Reveal`. That is real craft.

## Inconsistencies and dead ends in the tokens or components

- The saved design history says IBM Plex Mono, but `layout.tsx` loads `Fragment_Mono` and `globals.css` maps `--font-fragment-mono`. Either the note or the font is wrong.
- `--radius-card: 28px` exists, but no provided component uses a `rounded-card` class. Controls use `rounded-full`. The radius token may be dead.
- `--sel-l` and `--sel-c` are defined for selected card colours, but no provided component consumes them.
- There are two grayscale systems: the `.art` CSS filter and the `LOOK` values inside `StoryHero`. They can drift and currently express different grey levels.
- Oakfrogs dark mode does not override `--key-hi`, `--key-shadow`, `--glass-hi`, or `--glass-shadow`. It inherits them from the default dark theme, so its surface shadows are not fully part of the palette trial.
- The light token block is duplicated in two selectors. Any future change must be made twice.
- The `--add-*` tokens are the same blue as the accent. "Add" has no distinct semantic colour, which undermines the idea of a full-colour system.
- Landing components do not use the `lib/ui.ts` button standard described in the project notes. They duplicate long pill and press strings.

## Ten highest-value changes, ordered, each with the exact files to touch

1. Make card art full colour by default.

   Files: `frontend/src/app/globals.css`, `frontend/src/components/landing/StoryHero.tsx`

   In globals.css, change `.art` from `filter: grayscale(1) contrast(1.1)` to something like `filter: contrast(1.08)`. Keep the hover scale. In `StoryHero.tsx`, change `LOOK.wall` from `{ g: 0.28, dim: 0.2, ring: 0 }` to `{ g: 0, dim: 0.18, ring: 0 }`, and change `LOOK.plain` from `{ g: 1, dim: 0.38, ring: 0 }` to `{ g: 0, dim: 0.28, ring: 0 }`. This is the largest single fix for the black-and-white complaint.

2. Add full-colour semantic roles instead of one blue accent plus red.

   File: `frontend/src/app/globals.css`

   In the dark root, give `add` its own green, for example `--add-text: #8fc99a`, `--add-line: rgba(143, 201, 154, 0.42)`, `--add-bg: rgba(143, 201, 154, 0.12)`. Add a warning amber such as `--warn: #d9a441` and a combo violet such as `--combo: #a47bd4`. Map them in `@theme inline`. Keep `--accent` for the main action only.

3. Rebuild `KnowWhatYouBuilt` as a deck artifact, not a dashboard bento.

   Files: `frontend/src/components/landing/KnowWhatYouBuilt.tsx`, `frontend/src/components/landing/landing.css`

   Use full-colour card art, dotted or glass surfaces, vertical mono metadata, and a bracket dial or glowing HUD outline. Remove or replace the `.ticks` row and plain `.bars` rectangles. Preserve the real analysis copy.

4. Make `Reveal` motion meaningful or remove it.

   Files: `frontend/src/components/landing/Reveal.tsx`, `frontend/src/components/landing/landing.css`

   Do not fade every child at once. If motion remains, reveal the curve, rail, or card art first. A generic fade-up is not worth the template feel.

5. Untemplate the section headings and ledes.

   Files: `frontend/src/components/landing/CompareAnyTwo.tsx`, `frontend/src/components/landing/KnowWhatYouBuilt.tsx`, `frontend/src/components/landing/SharedDecks.tsx`

   Replace generic lines like "Learn from shared decks" and "See every card that came in or went out" with the concrete names, numbers, and dates already present in `sample.ts`. Specific data beats category copy.

6. Bring the rail and card-art hover language into the rest of the page.

   Files: `frontend/src/components/landing/CompareAnyTwo.tsx`, `frontend/src/components/landing/SharedDecks.tsx`, `frontend/src/components/landing/landing.css`

   Use small version rail motifs for the pickers, let shared decks expand into a visible history strip, and show card art large on hover rather than using flat rows and delta bars.

7. Use the existing `--atm` atmosphere system on the landing page.

   Files: `frontend/src/components/landing/StoryHero.tsx`, `frontend/src/components/landing/landing.css`

   Set `--atm` from the sample commander art and add `atm-accent` or `atm-accent-glow` classes to the hero frame, compare section, and shared section. This makes the commander's own colour bleed into the UI.

8. Replace copied CTA and pill strings with the `lib/ui.ts` standard.

   Files: `frontend/src/app/page.tsx`, `frontend/src/components/landing/StoryHero.tsx`, `frontend/src/components/landing/SharedDecks.tsx`, `frontend/src/lib/ui.ts`

   Remove the repeated `press inline-flex...` and `pill inline-flex...` strings. Use the standard button exports. This reduces the generated-string look and keeps the app consistent.

9. Clean the token layer and font mismatch.

   Files: `frontend/src/app/globals.css`, `frontend/src/app/layout.tsx`

   Remove the duplicated light block, wire or delete `--radius-card`, `--sel-l`, and `--sel-c`, complete Oakfrogs shadow tokens, and reconcile Fragment Mono with the saved IBM Plex Mono decision.

10. Add low-level texture to large flat surfaces.

    Files: `frontend/src/app/globals.css`, `frontend/src/components/landing/landing.css`

    Apply `.dotted` or a very faint grain layer to `.sec`, `.bento`, `.panel`, or `.frame`. Keep it around 2 to 4 percent opacity so the page stops reading as pure flat digital black.