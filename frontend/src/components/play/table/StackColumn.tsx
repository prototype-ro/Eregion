"use client";

import { ArrowRightIcon } from "@phosphor-icons/react";
import { t } from "@/lib/play/copy";
import type { StackPlan } from "@/lib/play/layout";
import type { GameObject, ObjectId } from "@/lib/play/protocol";

interface EntryProps {
  object: GameObject;
  first: boolean;
  /** Whose it is, and what it points at, by name. */
  owner: string;
  targets: string[];
  lit: boolean;
  /** It can be chosen for the open question, or already is. */
  pick?: "open" | "chosen" | null;
  thumb: number;
  nameLines: 1 | 2;
  onHover: (id: ObjectId | null) => void;
  onOpen: (id: ObjectId) => void;
}

/** A card's art as a wide strip: the art crop when there is one, else the art window of the whole card. */
export function artStrip(object: GameObject, square = false): React.CSSProperties | undefined {
  const image = object.image;
  if (!image) return undefined;
  if (image.artCrop) return { backgroundImage: `url("${image.artCrop}")`, backgroundSize: "cover", backgroundPosition: "50% 28%" };
  return { backgroundImage: `url("${image.normal}")`, backgroundSize: square ? "150% auto" : "116% auto", backgroundPosition: square ? "50% 22%" : "50% 17%" };
}

function Entry({ object, first, owner, targets, lit, pick, thumb, nameLines, onHover, onOpen }: EntryProps) {
  const name = object.name || t("badge.faceDown");
  return (
    <button
      type="button"
      className="play-stack-entry"
      data-first={first || undefined}
      data-lit={lit || undefined}
      data-pick={pick || undefined}
      aria-pressed={pick ? pick === "chosen" : undefined}
      aria-label={`${t("table.stack.entry", { card: name, player: owner })}${first ? `, ${t("zone.stack.resolvesNext")}` : ""}${targets.length > 0 ? `. ${t("table.stack.targets", { names: targets.join(", ") })}` : ""}`}
      onPointerEnter={(event) => event.pointerType === "mouse" && onHover(object.id)}
      onPointerLeave={() => onHover(null)}
      onFocus={() => onHover(object.id)}
      onBlur={() => onHover(null)}
      onClick={() => onOpen(object.id)}
    >
      <span className="play-stack-thumb" style={{ height: thumb, ...artStrip(object) }} />
      <span className="play-stack-name" style={{ WebkitLineClamp: nameLines }}>
        {name}
      </span>
      <span className="play-caps play-stack-facts">
        <span>{owner}</span>
        {targets.length > 0 && (
          <span className="play-stack-targets">
            <ArrowRightIcon size={10} weight="bold" aria-hidden />
            {targets.join(", ")}
          </span>
        )}
      </span>
    </button>
  );
}

interface Props {
  stack: GameObject[];
  plan: StackPlan;
  seatName: (id: string) => string | null;
  /** The name of an object or a seat. */
  label: (id: string) => string;
  /** The entry the pointer or the keyboard is on. */
  lit: ObjectId | null;
  onHover: (id: ObjectId | null) => void;
  onOpen: (id: ObjectId) => void;
  /** Entries that can be chosen for the open question (a spell to counter), and those that are. */
  selectable: ReadonlySet<string>;
  selected: ReadonlySet<string>;
}

/**
 * The stack, written out at the right edge of a wide screen: top first, each entry its picture, its name, whose it is
 * and what it points at. Pointing at an entry lights its arrows on the table and brings up the card; a press opens it.
 */
export function StackColumn({ stack, plan, seatName, label, lit, onHover, onOpen, selectable, selected }: Props) {
  const rest = stack.length - plan.shown;
  return (
    <section className="play-stack" style={{ right: plan.right, top: plan.top - 46, width: plan.width }} aria-label={t("zone.stack.name")}>
      <p className="play-caps play-stack-head">
        <span>{t("zone.stack.name")}</span>
        <span className="play-num text-[1.5em] !font-light">{stack.length}</span>
      </p>
      <p className="play-caps play-stack-next">{t("zone.stack.resolvesNext")}</p>
      <ol>
        {stack.slice(0, plan.shown).map((object, order) => (
          <li key={object.id} style={{ height: plan.pitch }}>
            <Entry object={object} first={order === 0} owner={seatName(object.controller) ?? ""} targets={object.targets.map(label)} lit={lit === object.id} pick={selected.has(object.id) ? "chosen" : selectable.has(object.id) ? "open" : null} thumb={plan.thumb} nameLines={plan.nameLines} onHover={onHover} onOpen={onOpen} />
          </li>
        ))}
      </ol>
      {rest > 0 && <p className="play-caps play-dim">{t("table.stack.more", { count: rest })}</p>}
    </section>
  );
}

/** The same entries as a list in a sheet, for a phone and for the overview, where the column has no room. */
export function StackSheet({ stack, seatName, label, onOpen, onClose, selectable, selected }: Omit<Props, "plan" | "lit" | "onHover"> & { onClose: () => void }) {
  return (
    <div className="absolute inset-0 z-40 flex items-end justify-center sm:items-center sm:p-6" role="dialog" aria-modal="true" aria-label={t("zone.stack.name")}>
      <button type="button" className="absolute inset-0 cursor-default bg-black/60" onClick={onClose} aria-label={t("table.close")} />
      <div className="play-panel play-rise relative flex max-h-[70%] w-full max-w-[420px] flex-col px-5 pb-5">
        <div className="flex flex-none items-center justify-between gap-4 pt-1 pb-2">
          <h2 className="play-caps">
            {t("zone.stack.name")} <span className="play-dim">{stack.length}</span>
          </h2>
          <button type="button" className="play-act" onClick={onClose}>
            {t("table.close")}
          </button>
        </div>
        {stack.length === 0 ? (
          <p className="py-6 opacity-60">{t("zone.stack.empty")}</p>
        ) : (
          <ol className="play-scroll play-stack-list">
            {stack.map((object, order) => (
              <li key={object.id}>
                {order === 0 && <p className="play-caps play-stack-next">{t("zone.stack.resolvesNext")}</p>}
                <Entry object={object} first={order === 0} owner={seatName(object.controller) ?? ""} targets={object.targets.map(label)} lit={false} pick={selected.has(object.id) ? "chosen" : selectable.has(object.id) ? "open" : null} thumb={56} nameLines={2} onHover={() => undefined} onOpen={onOpen} />
              </li>
            ))}
          </ol>
        )}
      </div>
    </div>
  );
}
