"use client";

import { useState } from "react";
import { t } from "@/lib/play/copy";
import type { GameObject, Prompt } from "@/lib/play/protocol";
import type { Selection } from "@/lib/play/selection";
import { CardPicture } from "./CardPanel";

interface Props {
  prompt: Extract<Prompt, { kind: "pick" | "order" | "piles" }>;
  selection: Selection;
  narrow: boolean;
  top: number;
  pick: (id: string) => void;
  choosePile: (pile: number) => void;
  onInspect: (object: GameObject) => void;
}

interface Group {
  key: string;
  object: GameObject;
  ids: string[];
}

/** Copies of the same card are shown once, with a count: a library holds a dozen of the same land. */
function grouped(objects: GameObject[]): Group[] {
  const groups = new Map<string, Group>();
  for (const object of objects) {
    const key = `${object.name}|${object.image?.normal ?? ""}|${object.kind}`;
    const group = groups.get(key);
    if (group) group.ids.push(object.id);
    else groups.set(key, { key, object, ids: [object.id] });
  }
  return [...groups.values()];
}

function Face({ object }: { object: GameObject }) {
  return object.image ? (
    <CardPicture url={object.image.normal} alt="" lazy />
  ) : (
    <span className="flex aspect-[5/7] w-full items-start rounded-[4.6%] border border-line bg-surface-2 p-2 text-left text-[11px] leading-tight">{object.name || "Hidden card"}</span>
  );
}

/**
 * Cards a prompt is about that lie in no zone on the table: cards found in a library, revealed cards, piles. They are
 * laid out in a tray over the table to choose from, each with its name under it. The tray can be folded away to look
 * at the table and brought back.
 */
export function ShownTray({ prompt, selection, narrow, top, pick, choosePile, onInspect }: Props) {
  const [folded, setFolded] = useState(false);
  if (prompt.shown.length === 0) return null;
  const wide = narrow ? 86 : 124;
  const title = prompt.kind === "piles" ? t("table.shown.piles") : prompt.kind === "order" ? t("table.shown.order") : t("table.shown.pick");

  const card = (object: GameObject, ids: string[], canPick: boolean, width = wide) => {
    const chosen = ids.filter((id) => selection.picks.includes(id)).length;
    const on = chosen > 0;
    return (
      <li key={object.id} style={{ width }} className="flex-none">
        <button
          type="button"
          aria-pressed={canPick ? on : undefined}
          className="block w-full p-0.5 text-left transition-shadow"
          style={on ? { boxShadow: "0 0 0 1px var(--w-accent), 0 0 18px -2px var(--w-accent)" } : undefined}
          onClick={() => {
            if (!canPick) return onInspect(object);
            // One more copy of this card while there is one; when all are chosen, they are put back.
            const next = ids.find((id) => !selection.picks.includes(id));
            if (next && !(prompt.kind === "pick" && prompt.max === 1 && on)) pick(next);
            else ids.filter((id) => selection.picks.includes(id)).forEach(pick);
          }}
          onContextMenu={(event) => {
            event.preventDefault();
            onInspect(object);
          }}
        >
          <Face object={object} />
        </button>
        <p className="truncate px-1 pt-0.5 text-[11px] text-muted">
          {object.name || "Hidden card"}
          {ids.length > 1 && <span className="font-mono"> x{ids.length}</span>}
          {canPick && chosen > 0 && ids.length > 1 && <span className="font-mono text-ink"> ({chosen})</span>}
        </p>
      </li>
    );
  };

  return (
    <section
      className="play-panel play-rise absolute z-30 flex flex-col gap-1 px-5 pt-1 pb-4"
      style={narrow ? { left: 6, right: 6, top: top + 6, maxHeight: folded ? undefined : "50%" } : { left: "50%", top: top + 14, width: "min(920px, 62%)", transform: "translateX(-50%)", maxHeight: folded ? undefined : "58%" }}
      aria-label={title}
    >
      <div className="flex items-center justify-between gap-3">
        <h2 className="play-caps">
          {title} <span className="play-dim">{prompt.shown.length}</span>
        </h2>
        <button type="button" className="play-act" onClick={() => setFolded((value) => !value)} aria-expanded={!folded}>
          {folded ? t("table.showCards") : t("table.seeTable")}
        </button>
      </div>
      {!folded &&
        (prompt.kind === "piles" ? (
          <div className="play-scroll flex min-h-0 flex-col gap-3 sm:flex-row">
            {prompt.piles.map((pile, index) => (
              <div key={index} className="min-w-0 flex-none sm:flex-1" style={index > 0 ? { borderLeft: "1px solid var(--rule)", paddingLeft: 12 } : undefined}>
                <div className="flex items-center justify-between gap-2">
                  <span className="play-caps play-dim">{t("table.pile", { number: index + 1, count: pile.length })}</span>
                  <button type="button" className="play-act" data-main="true" onClick={() => choosePile(index)}>
                    {t("table.takePile", { number: index + 1 })}
                  </button>
                </div>
                {/* On a phone each pile is one row that scrolls sideways, so both piles and their buttons stay in view. */}
                <ul className="flex gap-1.5 max-sm:overflow-x-auto sm:flex-wrap">{pile.map((id) => prompt.shown.find((object) => object.id === id)).filter((object): object is GameObject => !!object).map((object) => card(object, [object.id], false, narrow ? 64 : wide))}</ul>
              </div>
            ))}
          </div>
        ) : (
          <ul className="play-scroll flex min-h-0 flex-wrap content-start gap-1.5">
            {prompt.kind === "pick" ? grouped(prompt.shown.filter((object) => prompt.objects.includes(object.id))).map((group) => card(group.object, group.ids, true)) : prompt.shown.map((object) => card(object, [object.id], false))}
          </ul>
        ))}
    </section>
  );
}
