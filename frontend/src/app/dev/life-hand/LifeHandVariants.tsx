"use client";

import { OwnCorner, TopBand } from "@/components/play/table/Hud";
import { LIFE_HAND, LIFE_HAND_VARIANTS, type LifeHandVariant } from "@/components/play/table/LifeHand";
import "@/components/play/table/play-table.css";
import "@/components/play/table/play-actions.css";
import type { Seat, TableState } from "@/lib/play/protocol";
import { DEFAULT_SETTINGS, worldOf, worldVars } from "@/lib/play/worlds";

/*
 * Three ways to label a life total and a hand count, side by side, for the owner to choose from before anything more is
 * built. Static: the table's own top band and own corner (Hud.tsx) with made-up players, in the table's real styles,
 * at a desktop width and at a phone width. The one in use is LIFE_HAND in components/play/table/LifeHand.tsx.
 */

const seat = (id: string, name: string, life: number, handCount: number, extra: Partial<Seat> = {}): Seat => ({
  id,
  name,
  userId: null,
  connected: true,
  lost: false,
  life,
  counters: {},
  commanderDamage: {},
  manaPool: { W: 0, U: 0, B: 0, R: 0, G: 0, C: 0 },
  handCount,
  libraryCount: 71,
  sleeve: null,
  playmat: null,
  hand: null,
  battlefield: [],
  graveyard: [],
  exile: [],
  command: [],
  ...extra,
});

const STATE: TableState = {
  stage: "playing",
  turn: 6,
  phase: "combat",
  step: "Declare Attackers",
  activeSeat: "1",
  prioritySeat: "0",
  seats: [seat("0", "Aldis", 34, 9, { libraryCount: 68 }), seat("1", "Maren", 40, 5), seat("2", "Thane", 7, 0, { counters: { poison: 3 } }), seat("3", "Isolde", 21, 12)],
  stack: [],
  combat: [],
};

const NONE: ReadonlySet<string> = new Set();
const noop = () => undefined;

function Sample({ variant, narrow }: { variant: LifeHandVariant; narrow: boolean }) {
  const width = narrow ? 390 : 1180;
  return (
    <div
      className="play-table font-sans"
      // The table's root fills the window; here it is one framed sample.
      style={{ ...worldVars(worldOf(DEFAULT_SETTINGS.world)), position: "relative", inset: "auto", zIndex: 0, width, maxWidth: "100%", height: narrow ? 250 : 210, flex: "none", backgroundImage: "radial-gradient(120% 90% at 50% 45%, rgba(120, 132, 128, 0.34), rgba(0, 0, 0, 0) 70%)" } as React.CSSProperties}
    >
      <TopBand
        state={STATE}
        you="0"
        narrow={narrow}
        width={width}
        view={{ kind: "seat", index: 0 }}
        home={0}
        exitHref="/play"
        linkNote={null}
        canConcede={false}
        logOpen={false}
        onLog={noop}
        onConcede={noop}
        onResync={noop}
        onUndo={noop}
        onView={noop}
        pickable={NONE}
        picked={NONE}
        pickLabel=""
        onPick={noop}
        flashes={{ "2": { delta: -3, key: 1 } }}
        news={NONE}
        struck={new Set(["2"])}
        mats
        onMats={noop}
        follow
        onFollow={noop}
        autoPay
        onAutoPay={noop}
        speed="normal"
        onSpeed={noop}
        keyHints
        onKeyHints={noop}
        sound={false}
        onSound={noop}
        settings={DEFAULT_SETTINGS}
        onSettings={noop}
        lifeHand={variant}
      />
      <OwnCorner seat={STATE.seats[0]} narrow={narrow} flash={undefined} struck={false} pick={false} chosen={false} pickLabel="" onPick={noop} lifeHand={variant} style={narrow ? { left: 10, right: 10, bottom: 14 } : { left: 28, bottom: 16, maxWidth: 520 }} />
    </div>
  );
}

export function LifeHandVariants() {
  return (
    <main className="min-h-screen bg-black px-6 py-10 text-white">
      <h1 className="font-display text-[44px] leading-none">Life and hand</h1>
      <p className="max-w-[70ch] pt-3 text-[15px] opacity-70">
        Three ways for a life total and a hand count to say what they are, for your own corner (bottom left of each sample) and for the other players (top band). Each is shown at a wide screen and at a phone. The table uses <strong>{LIFE_HAND_VARIANTS.find((one) => one.key === LIFE_HAND)?.name}</strong> now; to switch, change LIFE_HAND in components/play/table/LifeHand.tsx.
      </p>
      <p className="max-w-[70ch] pt-2 text-[13px] opacity-55">Made-up players. Thane has just lost 3 life and is being attacked; Aldis and Isolde hold more than seven cards.</p>
      <div className="flex flex-col gap-12 pt-10">
        {LIFE_HAND_VARIANTS.map((one) => (
          <section key={one.key} aria-label={one.name}>
            <h2 className="text-[17px] font-semibold">
              {one.name}
              {one.key === LIFE_HAND && <span className="pl-3 text-[13px] font-normal opacity-60">in use</span>}
            </h2>
            <p className="max-w-[70ch] pt-1 pb-4 text-[14px] opacity-65">{one.note}</p>
            <div className="flex flex-wrap items-start gap-6">
              <div className="max-w-full overflow-x-auto border border-white/15">
                <Sample variant={one.key} narrow={false} />
              </div>
              <div className="border border-white/15">
                <Sample variant={one.key} narrow />
              </div>
            </div>
          </section>
        ))}
      </div>
    </main>
  );
}
