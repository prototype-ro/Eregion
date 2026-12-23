"use client";

import { CardsIcon, HeartIcon } from "@phosphor-icons/react";
import { t } from "@/lib/play/copy";

/**
 * How a life total and a hand count say what they are, for the player's own corner and for each other player in the
 * top band. Three ways, side by side at /dev/life-hand:
 * - "words":   the word before the number ("Life 40", "Hand 7");
 * - "icons":   a heart before life, a pair of cards before the hand;
 * - "stacked": the number with its word under it, as on a scoreboard.
 * `LIFE_HAND` is the one the table uses: change it here to switch.
 */
export type LifeHandVariant = "words" | "icons" | "stacked";
export const LIFE_HAND: LifeHandVariant = "stacked";
export const LIFE_HAND_VARIANTS: readonly { key: LifeHandVariant; name: string; note: string }[] = [
  { key: "words", name: "A. Words", note: "The word before the number. Nothing to learn; takes the most room in the band." },
  { key: "icons", name: "B. Icons", note: "A heart before life, cards before the hand. Shortest; the words are in the tooltip and for screen readers." },
  { key: "stacked", name: "C. Stacked", note: "The number with its word under it. Life and hand read as a pair of totals, and the band stays short." },
];

/**
 * A life total, labelled. The number keeps the classes the table's life effects are keyed on (`play-own-life`,
 * `play-seat-life`); `children` is the change written beside it for a moment.
 */
export function LifeStat({ variant = LIFE_HAND, own = false, life, change, children }: { variant?: LifeHandVariant; own?: boolean; life: number; change?: "down" | "up"; children?: React.ReactNode }) {
  const word = t("control.life.label");
  const number = (
    <span className={`play-num ${own ? "play-own-life" : "play-seat-life"}`} data-change={change} {...(own ? { role: "status", "aria-label": `${word}: ${life}` } : {})}>
      {life}
      {children}
    </span>
  );
  return (
    <span className="play-stat" data-variant={variant} data-own={own || undefined} data-stat="life" title={variant === "icons" ? word : undefined}>
      {variant === "words" && (
        <span className="play-stat-label" aria-hidden>
          {word}
        </span>
      )}
      {variant === "icons" && <HeartIcon weight="fill" className="play-stat-icon" aria-hidden />}
      {number}
      {variant === "stacked" && (
        <span className="play-stat-label" aria-hidden>
          {word}
        </span>
      )}
    </span>
  );
}

/** How many cards a player holds, labelled. `over` marks a hand above seven. */
export function HandStat({ variant = LIFE_HAND, own = false, count, over = false }: { variant?: LifeHandVariant; own?: boolean; count: number; over?: boolean }) {
  const word = t("zone.hand.name");
  return (
    <span className="play-stat" data-variant={variant} data-own={own || undefined} data-stat="hand" data-over={over || undefined} title={variant === "icons" ? word : undefined} aria-label={`${word}: ${count}`}>
      {variant === "words" && (
        <span className="play-stat-label" aria-hidden>
          {word}
        </span>
      )}
      {variant === "icons" && <CardsIcon className="play-stat-icon" aria-hidden />}
      <span className="play-num play-stat-num" aria-hidden>
        {count}
      </span>
      {variant === "stacked" && (
        <span className="play-stat-label" aria-hidden>
          {word}
        </span>
      )}
    </span>
  );
}
