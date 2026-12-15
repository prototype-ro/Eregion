"use client";

import { useState } from "react";
import { ManaCost, ManaText } from "@/components/Mana";
import { keywordHelp, t } from "@/lib/play/copy";
import { isCardShaped, isScryfall } from "./textures";
import type { GameObject } from "@/lib/play/protocol";
import { btn } from "@/lib/ui";

const describe = (object: GameObject) => object.name || (object.faceDown ? t("badge.faceDown") : "Unknown card");

/**
 * A card's picture in a card-shaped box. Scryfall's pictures are whole cards. A player's own picture can be any
 * shape: one shaped like a card fills the box (cut at the edges, not stretched), anything else is shown whole in its own shape.
 */
export function CardPicture({ url, alt, lazy = false }: { url: string; alt: string; lazy?: boolean }) {
  const [whole, setWhole] = useState(false);
  return (
    <span className={`block w-full overflow-hidden bg-surface-2 ${whole ? "rounded-lg" : "aspect-[5/7] rounded-[4.6%]"}`}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={url}
        alt={alt}
        loading={lazy ? "lazy" : undefined}
        draggable={false}
        className={whole ? "block h-auto max-h-[60vh] w-full object-contain" : "block h-full w-full object-cover"}
        onLoad={(event) => !isScryfall(url) && setWhole(!isCardShaped(event.currentTarget.naturalWidth, event.currentTarget.naturalHeight))}
      />
    </span>
  );
}

/** The glossary entries for the keywords a card's text opens with ("Flying, haste"). */
function keywordsIn(text: string): { name: string; text: string }[] {
  const found = new Map<string, { name: string; text: string }>();
  for (const line of text.split("\n")) {
    const plain = line.replace(/\(.*?\)/g, "");
    if (plain.length > 60 || /[.:—]/.test(plain)) continue;
    for (const part of plain.split(/[,;]/)) {
      const help = keywordHelp(part);
      if (help) found.set(help.name, help);
    }
  }
  return [...found.values()].slice(0, 4);
}

/** A card large enough to read: its picture, and under it (never on it) its words and what is on it right now. */
export function CardDetails({ object, controller, width }: { object: GameObject; controller: string | null; width: number }) {
  const counters = Object.entries(object.counters).filter(([, count]) => count > 0);
  const facts = [
    object.kind === "token" ? t("badge.token") : null,
    object.kind === "ability" ? "Ability on the stack" : null,
    object.kind === "spell" ? "Spell on the stack" : null,
    object.isCommander ? t("badge.commander") : null,
    object.tapped ? t("badge.tapped") : null,
    object.summoningSick ? t("badge.summoningSick") : null,
    object.attachedTo ? t("badge.attached") : null,
    object.damage > 0 ? `${object.damage} damage` : null,
    ...counters.map(([name, count]) => `${name} x${count}`),
  ].filter((fact): fact is string => fact !== null);
  return (
    <div style={{ width }}>
      {object.image && <CardPicture url={object.image.normal} alt={describe(object)} />}
      <div className={object.image ? "pt-3" : ""}>
        <div className="flex items-baseline justify-between gap-3">
          <h3 className="text-[16px] leading-tight font-semibold">{describe(object)}</h3>
          <ManaCost cost={object.manaCost} className="flex-none text-[13px]" />
        </div>
        {object.typeLine && <p className="pt-0.5 text-[12px] text-muted">{object.typeLine}</p>}
        {object.rulesText && (
          <p className="pt-2 text-[13px] leading-snug whitespace-pre-line">
            <ManaText text={object.rulesText} />
          </p>
        )}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pt-2 font-mono text-[12px] text-muted">
          {object.power !== null && object.toughness !== null && (
            <span className="text-[15px] text-accent-text">
              {object.power}/{object.toughness}
            </span>
          )}
          {object.loyalty !== null && <span className="text-[15px] text-accent-text">Loyalty {object.loyalty}</span>}
          {facts.map((fact) => (
            <span key={fact}>{fact}</span>
          ))}
          {controller && <span>{controller}</span>}
        </div>
        {keywordsIn(object.rulesText).map((keyword) => (
          <p key={keyword.name} className="pt-1.5 text-[12px] leading-snug text-muted">
            <span className="text-ink">{keyword.name}.</span> {keyword.text}
          </p>
        ))}
      </div>
    </div>
  );
}

/** The panel a mouse pointer brings up, on the side of the screen away from the card. */
export function HoverPreview({ object, controller, side, top, offset = 14 }: { object: GameObject; controller: string | null; side: "left" | "right"; top: number; offset?: number }) {
  return (
    <aside className="play-panel play-rise pointer-events-none absolute z-30 p-3" style={{ [side]: offset, top }} aria-live="off">
      <CardDetails object={object} controller={controller} width={268} />
    </aside>
  );
}

/** The sheet a long press opens. It stays until dismissed, with the action for the card when there is one. */
export function InspectSheet({ object, controller, action, onAct, onClose }: { object: GameObject; controller: string | null; action: string | null; onAct: () => void; onClose: () => void }) {
  // Lifting the finger that opened the sheet lands on its backdrop: that first touch must not close it again.
  const [opened] = useState(() => Date.now());
  return (
    <div className="absolute inset-0 z-50 flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-label={describe(object)}>
      <button type="button" className="absolute inset-0 cursor-default bg-black/70" onClick={() => Date.now() - opened > 500 && onClose()} aria-label="Close" />
      <div className="play-panel play-rise play-scroll relative max-h-full p-4">
        <CardDetails object={object} controller={controller} width={Math.min(300, typeof window === "undefined" ? 300 : window.innerWidth - 64)} />
        <div className="flex justify-end gap-2 pt-4">
          <button type="button" className={btn.secondary} onClick={onClose}>
            Close
          </button>
          {action && (
            <button type="button" className={btn.primary} onClick={onAct}>
              {action}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

/** Every card of a graveyard or an exile pile, to read through. */
export function ZoneSheet({ title, objects, onInspect, onClose }: { title: string; objects: GameObject[]; onInspect: (object: GameObject) => void; onClose: () => void }) {
  return (
    <div className="absolute inset-0 z-40 flex items-end justify-center sm:items-center sm:p-6" role="dialog" aria-modal="true" aria-label={title}>
      <button type="button" className="absolute inset-0 cursor-default bg-black/70" onClick={onClose} aria-label="Close" />
      <div className="play-panel play-rise relative flex max-h-[80%] w-full max-w-[760px] flex-col p-4">
        <div className="flex items-center justify-between gap-4 pb-3">
          <h2 className="font-display text-[28px] leading-none">{title}</h2>
          <button type="button" className={btn.secondary} onClick={onClose}>
            Close
          </button>
        </div>
        {objects.length === 0 ? (
          <p className="py-6 text-muted">Empty.</p>
        ) : (
          <ul className="play-scroll grid grid-cols-[repeat(auto-fill,minmax(104px,1fr))] gap-3">
            {[...objects].reverse().map((object) => (
              <li key={object.id}>
                <button type="button" className="block w-full rounded-lg text-left outline-offset-2 focus-visible:outline-2 focus-visible:outline-accent-text" onClick={() => onInspect(object)}>
                  {object.image ? (
                    <CardPicture url={object.image.normal} alt="" lazy />
                  ) : (
                    <span className="block aspect-[5/7] w-full rounded-[4.6%] border border-line bg-surface-2" />
                  )}
                  <span className="block truncate pt-1 text-[12px] text-muted">{describe(object)}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
