"use client";

import { CardsIcon, CrownIcon, SquaresFourIcon, StackIcon, WifiSlashIcon } from "@phosphor-icons/react";
import { t } from "@/lib/play/copy";
import { MANA_COLORS, type Seat, type SeatId, type TableState } from "@/lib/play/protocol";
import type { TableView } from "@/lib/play/views";
import { tierUrl } from "./textures";

export interface LifeFlash {
  delta: number;
  key: number;
}

interface Props {
  state: TableState;
  you: SeatId | null;
  view: TableView;
  narrow: boolean;
  /** Distance from the top of the table, under the top bar. */
  top: number;
  /** Room at the bottom the rail must leave free, on a wide screen. */
  bottom: number;
  onView: (view: TableView) => void;
  /** Seats that can be chosen for the open prompt, those already chosen, and what choosing one is called. */
  pickable: ReadonlySet<string>;
  picked: ReadonlySet<string>;
  pickLabel: string;
  onPick: (seat: SeatId) => void;
  flashes: Record<string, LifeFlash>;
  /** Seats where something happened that the player has not looked at yet. */
  news: ReadonlySet<string>;
}

/** The commander's picture, cut to its art. A plain mark when the seat has none. */
function Thumb({ seat, size }: { seat: Seat; size: number }) {
  const commander = seat.command[0] ?? seat.battlefield.find((object) => object.owner === seat.id && object.typeLine.includes("Legendary") && object.typeLine.includes("Creature"));
  const image = commander?.image ?? null;
  // The art alone when the card has it; otherwise the whole card, cut to where its art is.
  const crop = image?.artCrop ?? null;
  const url = crop ?? (image ? tierUrl(image.normal, "small") : null);
  return (
    <span
      className="flex-none overflow-hidden rounded-full border border-line bg-surface-2"
      style={{ width: size, height: size, ...(url ? { backgroundImage: `url("${url}")`, backgroundSize: crop ? "cover" : "178%", backgroundPosition: crop ? "50% 30%" : "50% 21%" } : null) }}
      aria-hidden
    />
  );
}

function Life({ seat, flash, className }: { seat: Seat; flash: LifeFlash | undefined; className: string }) {
  return (
    <span className={`relative flex-none font-mono leading-none text-ink ${className}`}>
      {seat.life}
      {flash && (
        <span key={flash.key} className={`play-delta absolute -top-1 left-full ml-1 text-[0.62em] ${flash.delta < 0 ? "text-danger" : "text-accent-text"}`}>
          {flash.delta > 0 ? `+${flash.delta}` : flash.delta}
        </span>
      )}
    </span>
  );
}

/**
 * The players, always on screen, and the switch between the views of the table: a player's row opens that player's
 * table, the local player's own row comes home, and one control opens the overview. A column on a wide screen, a strip
 * under the top bar on a phone.
 */
export function PlayerRail({ state, you, view, narrow, top, bottom, onView, pickable, picked, pickLabel, onPick, flashes, news }: Props) {
  const overview = view.kind === "overview";
  const rows = state.seats.map((seat, index) => {
    const mine = seat.id === you;
    const active = state.activeSeat === seat.id && !seat.lost;
    const priority = state.prioritySeat === seat.id && !seat.lost;
    const viewed = view.kind === "seat" && view.index === index;
    const alert = news.has(seat.id) && !viewed && !overview;
    const mana = MANA_COLORS.filter((color) => seat.manaPool[color] > 0);
    const counters = Object.entries(seat.counters).filter(([, count]) => count > 0);
    const commander = Object.entries(seat.commanderDamage).filter(([, amount]) => amount > 0);
    const worst = commander.reduce((most, [, amount]) => Math.max(most, amount), 0);
    const words = `${seat.name}${mine ? " (you)" : ""}, ${seat.life} life${active ? ", their turn" : ""}${priority ? ", has priority" : ""}${seat.connected ? "" : ", disconnected"}${alert ? ", something happened on their table" : ""}`;
    const pick = pickable.has(seat.id);
    const chosen = picked.has(seat.id);
    return { seat, index, mine, active, priority, viewed, alert, mana, counters, commander, worst, words, pick, chosen };
  });

  if (narrow) {
    return (
      <nav className="play-rail-strip absolute inset-x-0 z-20 flex items-stretch gap-1.5 overflow-x-auto px-1.5 py-1" style={{ top }} aria-label="Players">
        <button type="button" className="play-rail-chip flex-none" data-viewed={overview} aria-pressed={overview} aria-label="Overview of the whole table" onClick={() => onView({ kind: "overview" })}>
          <SquaresFourIcon size={18} />
        </button>
        {rows.map(({ seat, index, mine, active, priority, viewed, alert, mana, words, pick, chosen }) => (
          <span key={seat.id} className="relative flex flex-none items-stretch">
            <button type="button" className="play-rail-chip" data-viewed={viewed} data-active={active} data-lost={seat.lost} aria-pressed={viewed} aria-label={words} onClick={() => onView({ kind: "seat", index })}>
              {priority && <span className="play-priority" />}
              <span className={`max-w-[5.2em] truncate text-[12px] font-semibold ${active ? "text-ink" : "text-muted"}`}>{mine ? "You" : seat.name}</span>
              <Life seat={seat} flash={flashes[seat.id]} className="text-[15px]" />
              {!seat.connected && !seat.lost && <WifiSlashIcon size={12} className="flex-none text-danger" />}
              {mine &&
                mana.map((color) => (
                  <span key={color} className="inline-flex flex-none items-center gap-0.5 font-mono text-[11px] text-ink">
                    <i className={`ms ms-cost ms-${color.toLowerCase()} text-[0.8em]`} aria-label={color} role="img" />
                    {seat.manaPool[color]}
                  </span>
                ))}
              {alert && <span className="play-news" />}
            </button>
            {pick && (
              <button type="button" className="play-rail-pick ml-1" aria-pressed={chosen} onClick={() => onPick(seat.id)}>
                {chosen ? "Chosen" : pickLabel}
              </button>
            )}
          </span>
        ))}
      </nav>
    );
  }

  const tight = state.seats.length > 5;
  return (
    <nav className="play-scroll absolute left-3 z-20 flex w-[212px] flex-col gap-1.5" style={{ top: top + 12, maxHeight: `calc(100% - ${top + bottom + 24}px)` }} aria-label="Players">
      <button type="button" className="play-rail-row !min-h-9 justify-center gap-2 text-[13px]" data-viewed={overview} aria-pressed={overview} onClick={() => onView({ kind: "overview" })}>
        <SquaresFourIcon size={16} />
        Overview
      </button>
      {rows.map(({ seat, index, mine, active, priority, viewed, alert, mana, counters, commander, worst, words, pick, chosen }) => (
        <div key={seat.id} className="relative flex items-center gap-1.5">
          <button type="button" className="play-rail-row min-w-0 flex-1 gap-2.5" data-viewed={viewed} data-active={active} data-lost={seat.lost} data-tight={tight} aria-pressed={viewed} aria-label={words} onClick={() => onView({ kind: "seat", index })}>
            <Thumb seat={seat} size={tight ? 30 : 38} />
            <span className="flex min-w-0 flex-1 flex-col items-start gap-1">
              <span className="flex w-full items-center gap-1.5">
                {priority && <span className="play-priority" title="Has priority" />}
                <span className={`min-w-0 truncate text-[13px] font-semibold ${active ? "text-ink" : "text-muted"}`}>{seat.name}</span>
                {mine && <span className="flex-none font-mono text-[10px] text-accent-text">you</span>}
                {!seat.connected && !seat.lost && <WifiSlashIcon size={13} className="flex-none text-danger" aria-label="Disconnected" />}
                {seat.lost && <span className="flex-none font-mono text-[10px] tracking-wider text-danger uppercase">Out</span>}
              </span>
              <span className="flex w-full flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11px] text-muted">
                <span className="inline-flex items-center gap-1" title="Cards in hand">
                  <CardsIcon size={12} />
                  <span className="font-mono text-ink">{seat.handCount}</span>
                </span>
                <span className="inline-flex items-center gap-1" title="Cards in library">
                  <StackIcon size={12} />
                  <span className="font-mono text-ink">{seat.libraryCount}</span>
                </span>
                {worst > 0 && (
                  <span className="inline-flex items-center gap-1" title={commander.map(([key, amount]) => `${amount} ${t("control.commanderDamage.from", { commander: key.slice(key.indexOf(":") + 1) || "a commander" }).toLowerCase()}`).join(", ")}>
                    <CrownIcon size={12} />
                    <span className="font-mono text-ink">{worst}</span>
                  </span>
                )}
                {counters.map(([name, count]) => (
                  <span key={name} className="font-mono">
                    {name} <span className="text-ink">{count}</span>
                  </span>
                ))}
                {mana.map((color) => (
                  <span key={color} className="inline-flex items-center gap-0.5 font-mono text-ink">
                    <i className={`ms ms-cost ms-${color.toLowerCase()} text-[0.8em]`} aria-label={color} role="img" />
                    {seat.manaPool[color]}
                  </span>
                ))}
              </span>
            </span>
            <Life seat={seat} flash={flashes[seat.id]} className={tight ? "text-[20px]" : "text-[24px]"} />
            {alert && <span className="play-news absolute top-1.5 right-1.5" />}
          </button>
          {pick && (
            <button type="button" className="play-rail-pick !px-2.5" aria-pressed={chosen} onClick={() => onPick(seat.id)}>
              {chosen ? "Chosen" : pickLabel}
            </button>
          )}
        </div>
      ))}
    </nav>
  );
}
