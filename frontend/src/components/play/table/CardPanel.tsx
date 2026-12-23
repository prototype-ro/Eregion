"use client";

import { useEffect, useState } from "react";
import { ManaCost, ManaText } from "@/components/Mana";
import { faceUp, hasOtherFace } from "@/lib/play/cardMenu";
import { keywordHelp, t } from "@/lib/play/copy";
import { isCardShaped, isScryfall } from "./textures";
import type { GameObject } from "@/lib/play/protocol";

const describe = (object: GameObject) => object.name || (object.faceDown ? t("badge.faceDown") : "Unknown card");

/**
 * A card's picture in a card-shaped box. Scryfall's pictures are whole cards. A player's own picture can be any
 * shape: one shaped like a card fills the box (cut at the edges, not stretched), anything else is shown whole in its own shape.
 */
export function CardPicture({ url, alt, lazy = false }: { url: string; alt: string; lazy?: boolean }) {
  const [whole, setWhole] = useState(false);
  return (
    <span className={`block w-full overflow-hidden bg-surface-2 ${whole ? "" : "aspect-[5/7] rounded-[4.6%]"}`}>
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

/**
 * A card large enough to read: its picture, and under it (never on it) its words and what is on it right now.
 * `flipped` shows the face that is not up (a two-faced card's other picture, the other face's words); `textOnly` leaves
 * the picture out, for reading the rules.
 */
export function CardDetails({ object, controller, width, flipped = false, textOnly = false }: { object: GameObject; controller: string | null; width: number; flipped?: boolean; textOnly?: boolean }) {
  const twoFaced = hasOtherFace(object);
  const up = faceUp(object);
  const shownFace = flipped && twoFaced ? (up === "front" ? "back" : "front") : up;
  const picture = textOnly ? null : flipped && object.image?.back ? object.image.back : (object.image?.normal ?? null);
  // The words of the face being shown: the other face's when flipped and the engine sent them.
  const words = flipped && object.otherFace ? { ...object, ...object.otherFace } : object;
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
      {picture && <CardPicture key={picture} url={picture} alt={describe(words)} />}
      <div className={picture ? "pt-3" : ""}>
        {twoFaced && <p className="play-caps pb-1 opacity-60">{t(shownFace === "back" ? "card.face.back" : "card.face.front")}</p>}
        <div className="flex items-baseline justify-between gap-3">
          <h3 className="text-[16px] leading-tight font-semibold">{describe(words)}</h3>
          <ManaCost cost={words.manaCost} className="flex-none text-[13px]" />
        </div>
        {words.typeLine && <p className="pt-0.5 text-[12px] text-muted">{words.typeLine}</p>}
        {words.rulesText && (
          <p className={`pt-2 leading-snug whitespace-pre-line ${textOnly ? "text-[15px]" : "text-[13px]"}`}>
            <ManaText text={words.rulesText} />
          </p>
        )}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pt-2 font-mono text-[12px] text-muted">
          {words.power !== null && words.toughness !== null && (
            <span className="text-[15px] text-accent-text">
              {words.power}/{words.toughness}
            </span>
          )}
          {words.loyalty !== null && <span className="text-[15px] text-accent-text">Loyalty {words.loyalty}</span>}
          {facts.map((fact) => (
            <span key={fact}>{fact}</span>
          ))}
          {controller && <span>{controller}</span>}
        </div>
        {keywordsIn(words.rulesText).map((keyword) => (
          <p key={keyword.name} className="pt-1.5 text-[12px] leading-snug text-muted">
            <span className="text-ink">{keyword.name}.</span> {keyword.text}
          </p>
        ))}
      </div>
    </div>
  );
}

/** The panel a mouse pointer brings up, on the side of the screen away from the card. */
export function HoverPreview({ object, controller, side, top, offset = 14, flipped = false }: { object: GameObject; controller: string | null; side: "left" | "right"; top: number; offset?: number; /** F was pressed: the other face is shown. */ flipped?: boolean }) {
  return (
    <aside className="play-panel play-rise pointer-events-none absolute z-30 p-4" style={{ [side]: offset, top }} aria-live="off">
      <CardDetails object={object} controller={controller} width={268} flipped={flipped} />
      {hasOtherFace(object) && (
        <p className="play-keys !justify-start pt-2">
          <span>
            <kbd>F</kbd> {t("table.key.flip")}
          </span>
        </p>
      )}
    </aside>
  );
}

/** The sheet a long press opens. It stays until dismissed, with the action for the card when there is one. */
export function InspectSheet({ object, controller, action, onAct, other, onClose, startBack = false, textOnly = false }: { object: GameObject; controller: string | null; action: string | null; onAct: () => void; /** A second, quieter way to do the action. */ other?: { label: string; onAct: () => void } | null; onClose: () => void; /** Open on the face that is not up. */ startBack?: boolean; /** Open on the words alone. */ textOnly?: boolean }) {
  // Lifting the finger that opened the sheet lands on its backdrop: that first touch must not close it again.
  const [opened] = useState(() => Date.now());
  const [flipped, setFlipped] = useState(startBack);
  const twoFaced = hasOtherFace(object);
  const upNow = faceUp(object);
  // F turns the card over here too.
  useEffect(() => {
    if (!twoFaced) return;
    const onKey = (event: KeyboardEvent) => {
      if ((event.key === "f" || event.key === "F") && !event.metaKey && !event.ctrlKey && !event.altKey) setFlipped((on) => !on);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [twoFaced]);
  return (
    <div className="absolute inset-0 z-50 flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-label={describe(object)}>
      <button type="button" className="absolute inset-0 cursor-default bg-black/60" onClick={() => Date.now() - opened > 500 && onClose()} aria-label={t("table.close")} />
      <div className="play-panel play-rise play-scroll relative max-h-full px-5 pt-5 pb-2">
        <CardDetails object={object} controller={controller} flipped={flipped} textOnly={textOnly} width={Math.min(300, typeof window === "undefined" ? 300 : window.innerWidth - 64)} />
        <div className="flex flex-wrap justify-end gap-x-7 pt-2">
          {twoFaced && (
            <button type="button" className="play-act" aria-pressed={flipped} aria-keyshortcuts="F" onClick={() => setFlipped((on) => !on)}>
              {t((upNow === "back") !== flipped ? "card.menu.frontFace" : "card.menu.backFace")}
            </button>
          )}
          <button type="button" className="play-act" onClick={onClose}>
            {t("table.close")}
          </button>
          {action && other && (
            <button type="button" className="play-act" onClick={other.onAct}>
              {other.label}
            </button>
          )}
          {action && (
            <button type="button" className="play-act" data-main="true" onClick={onAct}>
              {action}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

/** Every card of a graveyard or an exile pile, to read through. */
export function ZoneSheet({ title, objects, onInspect, onMenu, onClose }: { title: string; objects: GameObject[]; onInspect: (object: GameObject) => void; /** A right click, a long press or Shift+F10 on a card: its menu, at that point. */ onMenu?: (object: GameObject, x: number, y: number) => void; onClose: () => void }) {
  return (
    <div className="absolute inset-0 z-40 flex items-end justify-center sm:items-center sm:p-6" role="dialog" aria-modal="true" aria-label={title}>
      <button type="button" className="absolute inset-0 cursor-default bg-black/60" onClick={onClose} aria-label={t("table.close")} />
      <div className="play-panel play-rise relative flex max-h-[80%] w-full max-w-[760px] flex-col px-5 pb-5">
        <div className="flex items-center justify-between gap-4 pt-1 pb-2">
          <h2 className="play-caps">{title}</h2>
          <button type="button" className="play-act" onClick={onClose}>
            {t("table.close")}
          </button>
        </div>
        {objects.length === 0 ? (
          <p className="py-6 text-muted">{t("table.empty")}</p>
        ) : (
          <ul className="play-scroll grid grid-cols-[repeat(auto-fill,minmax(104px,1fr))] gap-3">
            {[...objects].reverse().map((object) => (
              <li key={object.id}>
                <button
                  type="button"
                  className="block w-full text-left"
                  onClick={() => onInspect(object)}
                  onContextMenu={(event) => {
                    if (!onMenu) return;
                    event.preventDefault();
                    // From the keyboard there is no pointer: the menu opens at the card.
                    const box = event.currentTarget.getBoundingClientRect();
                    const fromKeys = event.clientX === 0 && event.clientY === 0;
                    onMenu(object, fromKeys ? box.left + box.width / 2 : event.clientX, fromKeys ? box.top + box.height / 2 : event.clientY);
                  }}
                >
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
