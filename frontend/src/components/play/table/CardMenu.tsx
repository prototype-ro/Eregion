"use client";

import { CaretLeftIcon } from "@phosphor-icons/react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ManaText } from "@/components/Mana";
import type { MenuEntry } from "@/lib/play/cardMenu";
import { t } from "@/lib/play/copy";
import { MANUAL_COPY, type ManualPanel } from "@/lib/play/manual";

/**
 * A card's or a player's menu, opened where the pointer was (or at the card, from the keyboard): the table menu's rows,
 * kept inside the window. Arrow keys, Home and End move, Enter or a click runs, Escape, Tab or a click outside closes.
 * Entries that start a group carry its heading ("By hand"). An entry that needs more said first (a count, a player)
 * opens its panel in place of the rows (`renderPanel`); Escape or Back returns to the rows.
 */
export function CardMenu({
  title,
  entries,
  x,
  y,
  onRun,
  onClose,
  renderPanel,
  startPanel = null,
}: {
  title: string;
  entries: MenuEntry[];
  x: number;
  y: number;
  onRun: (entry: MenuEntry) => void;
  onClose: () => void;
  /** Draws a panel; `close` closes the whole menu (after an action was sent). */
  renderPanel?: (panel: ManualPanel, close: () => void) => React.ReactNode;
  /** Opens straight on a panel (a player's life from the keyboard). */
  startPanel?: { panel: ManualPanel; label: string } | null;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<{ left: number; top: number } | null>(null);
  const [panel, setPanel] = useState<{ panel: ManualPanel; label: string } | null>(startPanel);
  // Lifting the finger of the long press that opened the menu lands on its backdrop: that touch must not close it.
  const [opened] = useState(() => Date.now());

  // Kept inside the window: it opens down and right of the point, and turns back where there is no room. A panel is
  // measured again, as it may be taller than the rows.
  useLayoutEffect(() => {
    const element = box.current;
    if (!element) return;
    const width = element.offsetWidth;
    const height = element.offsetHeight;
    const room = { width: window.innerWidth, height: window.innerHeight };
    const left = x + width + 8 > room.width ? Math.max(8, x - width) : x;
    const top = y + height + 8 > room.height ? Math.max(8, Math.min(y - height, room.height - height - 8)) : y;
    setPlace({ left: Math.max(8, Math.min(left, room.width - width - 8)), top: Math.max(8, top) });
  }, [x, y, entries.length, panel]);
  // The first entry (or the panel's first field) takes the keyboard once the menu is placed.
  useEffect(() => {
    if (!place) return;
    const element = box.current;
    if (!element) return;
    // A field takes the keyboard only where there is one: on a touch screen it would open the screen keyboard at once.
    const typing = !window.matchMedia("(pointer: coarse)").matches;
    const first = (typing ? element.querySelector<HTMLElement>("[data-autofocus]") : null) ?? element.querySelector<HTMLElement>("[role='menuitem']:not([data-back])") ?? element.querySelector<HTMLElement>("[role='menuitem']");
    if (!element.contains(document.activeElement) || panel) first?.focus();
    // Only when the menu is placed or the panel changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [place === null, panel]);

  const back = () => {
    setPanel(null);
    window.requestAnimationFrame(() => box.current?.querySelector<HTMLElement>("[role='menuitem']")?.focus());
  };

  const move = (event: React.KeyboardEvent) => {
    const target = event.target as HTMLElement;
    const field = target.tagName === "INPUT" || target.tagName === "SELECT" || target.tagName === "TEXTAREA";
    // Keys typed into a count or a name belong to that field; only Escape leaves it. The table never hears them.
    if (field && event.key !== "Escape") {
      event.stopPropagation();
      return;
    }
    const items = [...(box.current?.querySelectorAll<HTMLElement>("[role='menuitem']") ?? [])];
    const at = items.indexOf(document.activeElement as HTMLElement);
    const go = (index: number) => items[(index + items.length) % items.length]?.focus();
    switch (event.key) {
      case "ArrowDown":
        go(at + 1);
        break;
      case "ArrowUp":
        go(at - 1);
        break;
      case "Home":
        go(0);
        break;
      case "End":
        go(items.length - 1);
        break;
      case "Escape":
        if (panel) back();
        else onClose();
        break;
      case "Tab":
        // In a panel Tab walks its fields and answers; on the rows it closes the menu, as it always did.
        if (panel) {
          event.stopPropagation();
          return;
        }
        onClose();
        break;
      default:
        return;
    }
    // The table's own keys (Space, letters, Escape for the question) stay out of an open menu.
    event.preventDefault();
    event.stopPropagation();
  };

  let lastGroup: string | undefined;
  return (
    <>
      <button
        type="button"
        className="fixed inset-0 z-[60] cursor-default"
        tabIndex={-1}
        aria-label={t("table.closeMenu")}
        onClick={() => Date.now() - opened > 450 && onClose()}
        onContextMenu={(event) => {
          event.preventDefault();
          if (Date.now() - opened > 450) onClose();
        }}
      />
      <div
        ref={box}
        role="menu"
        aria-label={panel ? `${title}: ${panel.label}` : t("card.menu.label", { card: title })}
        className="play-menu play-cardmenu play-rise"
        data-panel={panel ? panel.panel : undefined}
        style={{ left: place?.left ?? x, top: place?.top ?? y, visibility: place ? "visible" : "hidden" }}
        onKeyDown={move}
      >
        <p className="play-menu-head play-caps" aria-hidden>
          <span className="truncate">{panel ? `${title} · ${panel.label}` : title}</span>
        </p>
        {panel && renderPanel ? (
          <>
            <button type="button" role="menuitem" className="play-menu-row mn-back" data-back onClick={back}>
              <CaretLeftIcon size={13} aria-hidden />
              <span>{MANUAL_COPY.back}</span>
            </button>
            {renderPanel(panel.panel, onClose)}
          </>
        ) : (
          entries.map((entry, index) => {
            const heading = entry.group && entry.group !== lastGroup ? entry.group : null;
            lastGroup = entry.group;
            return (
              <div key={entry.key} className="contents">
                {heading && (
                  <p className="play-caps mn-group" aria-hidden data-first={index === 0 || undefined}>
                    {heading}
                  </p>
                )}
                <button
                  type="button"
                  role="menuitem"
                  className="play-menu-row"
                  data-first={index === 0 || undefined}
                  aria-haspopup={entry.run.do === "panel" || entry.run.do === "seat" ? "menu" : undefined}
                  onClick={() => {
                    if (entry.run.do === "panel") {
                      setPanel({ panel: entry.run.panel, label: entry.label });
                      return;
                    }
                    // Another player's menu: the caller opens it in place of this one.
                    if (entry.run.do !== "seat") onClose();
                    onRun(entry);
                  }}
                >
                  <span className="min-w-0">{entry.engine ? <ManaText text={entry.label} /> : entry.label}</span>
                  {(entry.run.do === "panel" || entry.run.do === "seat") && <span className="mn-more" aria-hidden />}
                </button>
              </div>
            );
          })
        )}
      </div>
    </>
  );
}
