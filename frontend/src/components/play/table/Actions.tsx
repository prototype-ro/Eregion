"use client";

/*
 * What the table writes beside the cards while the player acts, as the owner chose it in /dev/actions-lab
 * (lib/play/actions.ts): the card lifted to the casting spot with Cast and Cancel; a choice opened at the card it is
 * about (mana colours in an arc at the land); the words of the spell in the spotlight; the banner for triggers and the
 * others' spells; "Ask to take back"; the count of a token pile that attacks; the hand's count and its warning line.
 *
 * Everything here is plain type on the world's shadow, as the rest of the table ("Smoke"): no panels, no boxes.
 */

import { useEffect, useRef, useState } from "react";
import { ManaCost, ManaText } from "@/components/Mana";
import { t } from "@/lib/play/copy";
import { besideClear, boxAt, firstClear, LIT_WEIGHT, type Box, type Obstacle } from "@/lib/play/placement";
import { arcPoints, besideAnchor, secondsLeft, COLOUR_NAMES, manaColourOf, type Announcement } from "@/lib/play/actions";
import { cleanLabel, oneLineRules, promptLines } from "@/lib/play/flow";
import type { Answer, GameObject, ObjectId, Prompt, Seat } from "@/lib/play/protocol";
import { answerFor, chooseKey, keyCounts, setKeyCount, type Selection } from "@/lib/play/selection";
import { LONG_CHOICE } from "@/lib/play/longChoice";
import { LongChoice } from "./LongChoice";
import { Act, Key, Stepper } from "./PromptBar";
import "./play-actions.css";

export interface Anchor {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** What can say where a card is drawn: the painted stage. */
export interface Locator {
  screenOf(id: string): { x: number; y: number; left: { x: number; y: number } } | null;
  /** The card's box as drawn, where the stage can say it exactly (the painted one); else it is worked out from screenOf. */
  rectOf?(id: string): Box | null;
}

/** What a placement must keep off, and the part of the screen it may use. */
export interface KeepOff {
  obstacles: readonly Obstacle[];
  bounds: Box;
}

const anchorBox = (at: Anchor): Box => boxAt(at.x, at.y, at.w, at.h);

/**
 * The player's permanents as boxes on the screen, those in `lit` (they can pay or act now) weighing most, followed a
 * few times a second while wanted. Nothing to keep off when `ids` is empty.
 */
const NO_BOXES: Obstacle[] = [];
/** How far a kept-clear box may drift, in pixels, before it is told again. */
const KEEP_SLACK = 3;

export function useKeepOff(stage: Locator | null, ids: readonly ObjectId[], lit: ReadonlySet<ObjectId>): Obstacle[] {
  const [boxes, setBoxes] = useState<Obstacle[]>(NO_BOXES);
  const key = ids.join(",") + "|" + [...lit].join(",");
  useEffect(() => {
    if (!stage || ids.length === 0) {
      setBoxes(NO_BOXES);
      return;
    }
    let last: Obstacle[] | null = null;
    const look = () => {
      const out: Obstacle[] = [];
      for (const id of ids) {
        let box = stage.rectOf?.(id) ?? null;
        if (!box) {
          const at = stage.screenOf(id);
          if (at) {
            const w = Math.max(24, Math.hypot(at.x - at.left.x, at.y - at.left.y) / 0.38);
            box = boxAt(at.x, at.y, w, w * 1.4);
          }
        }
        if (box) out.push({ ...box, weight: lit.has(id) ? LIT_WEIGHT : 1 });
      }
      // Told again only when a box really moved: the view leans a pixel or two with the pointer, and that alone must
      // not lay the table's words out again at every look.
      const same = !!last && last.length === out.length && out.every((b, i) => b.weight === last![i].weight && Math.abs(b.left - last![i].left) <= KEEP_SLACK && Math.abs(b.top - last![i].top) <= KEEP_SLACK && Math.abs(b.width - last![i].width) <= KEEP_SLACK && Math.abs(b.height - last![i].height) <= KEEP_SLACK);
      if (!same) {
        last = out;
        setBoxes(out);
      }
    };
    look();
    const timer = window.setInterval(look, 180);
    return () => window.clearInterval(timer);
    // `key` stands for ids and lit.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stage, key]);
  return boxes;
}

/**
 * The stack order beside a card of the player's waiting on the field while something else is on the stack: a quiet
 * numeral at its upper left, 1 being what resolves first.
 */
export function DepthAt({ stage, id, depth }: { stage: Locator | null; id: ObjectId; depth: number }) {
  const at = useAnchor(stage, id);
  if (!at) return null;
  return (
    <span className="pa-depth" style={{ left: at.x - at.w / 2 - 6, top: at.y - at.h / 2 - 4 }} aria-label={`Stack position ${depth}`}>
      {depth}
    </span>
  );
}

/**
 * A card of the player's waiting on the field while its spell is on the stack: "On the stack" under its bottom edge, with
 * its place in the stack before it once something else is on the stack too (1 resolves first).
 */
export function WaitingAt({ stage, id, depth }: { stage: Locator | null; id: ObjectId; depth: number | null }) {
  const at = useAnchor(stage, id);
  const self = useRef<HTMLSpanElement | null>(null);
  // Under the card unless the words about a spell (its name, text, targets) run over that line: then over its top edge.
  const [over, setOver] = useState(false);
  useEffect(() => {
    const el = self.current;
    if (!el || !at) return;
    const below = { left: at.x - at.w / 2, top: at.y + at.h / 2 + 5, right: at.x - at.w / 2 + el.offsetWidth, bottom: at.y + at.h / 2 + 5 + el.offsetHeight };
    const root = el.offsetParent?.getBoundingClientRect() ?? { left: 0, top: 0 };
    const hit = [...document.querySelectorAll(".pa-spot-words")].some((words) => {
      const box = words.getBoundingClientRect();
      const l = box.left - root.left;
      const t0 = box.top - root.top;
      return l < below.right + 6 && l + box.width > below.left - 6 && t0 < below.bottom + 4 && t0 + box.height > below.top - 4;
    });
    setOver((current) => (current === hit ? current : hit));
  });
  if (!at) return null;
  return (
    <span ref={self} className="pa-waiting" data-over={over || undefined} style={{ left: at.x - at.w / 2, top: over ? at.y - at.h / 2 - 5 : at.y + at.h / 2 + 5 }}>
      {depth !== null && <b aria-label={t("table.waiting.depth", { depth })}>{depth}</b>}
      {t("table.waiting.onStack")}
    </span>
  );
}

/** A short note beside a card, such as why it cannot be chosen now. */
export function NoteAt({ stage, id, text }: { stage: Locator | null; id: ObjectId; text: string }) {
  const at = useAnchor(stage, id);
  if (!at) return null;
  // Beside the card on the side with more room, on one line; under it when the card is narrow on a phone's middle.
  const width = typeof window === "undefined" ? 0 : window.innerWidth;
  const left = at.x > width / 2;
  return (
    <span className="pa-note" data-side={left ? "left" : "right"} role="status" style={{ left: left ? at.x - at.w / 2 - 12 : at.x + at.w / 2 + 12, top: at.y }}>
      {text}
    </span>
  );
}

/** Where a card is drawn, followed every frame while it is wanted; null while it is not drawn. */
export function useAnchor(stage: Locator | null, id: ObjectId | null): Anchor | null {
  const [anchor, setAnchor] = useState<Anchor | null>(null);
  useEffect(() => {
    if (!stage || !id) {
      setAnchor(null);
      return;
    }
    let frame = 0;
    let last: Anchor | null = null;
    const look = () => {
      const at = stage.screenOf(id);
      // `left` lies 0.38 of the card's width from its centre: the width follows.
      const next = at ? { x: at.x, y: at.y, w: Math.max(24, Math.hypot(at.x - at.left.x, at.y - at.left.y) / 0.38), h: 0 } : null;
      if (next) next.h = next.w * 1.4;
      const moved = !last || !next || Math.abs(last.x - next.x) > 0.5 || Math.abs(last.y - next.y) > 0.5 || Math.abs(last.w - next.w) > 0.5;
      if (moved && (last || next)) {
        last = next;
        setAnchor(next);
      }
      frame = requestAnimationFrame(look);
    };
    look();
    return () => cancelAnimationFrame(frame);
  }, [stage, id]);
  return anchor;
}

/** The card lifted to the casting spot: its name and cost, Cast (Enter) and Cancel (Esc). */
export function CastSpot({ object, at, verb, hold, byHand, narrow, width, onCast, onCancel, keep }: { object: GameObject; at: { x: number; y: number; w: number }; verb: string; hold: boolean; byHand: boolean; narrow: boolean; width: number; onCast: () => void; onCancel: () => void; keep?: KeepOff }) {
  const h = at.w * 1.4;
  const rules = oneLineRules(object.rulesText);
  // On a wide screen the words take the side of the card that covers none of the player's permanents.
  const clear = !narrow && keep ? besideClear(boxAt(at.x, at.y, at.w, h), { width: 300, height: h }, keep.obstacles, { ...keep.bounds, height: keep.bounds.height + h }, { gap: 26 }) : null;
  const side = narrow ? { right: width - (at.x - at.w / 2) + 12, width: Math.min(220, at.x - at.w / 2 - 22), textAlign: "right" as const } : clear ? { left: clear.left, width: 300 } : { left: at.x + at.w / 2 + 26, width: 300 };
  const topAt = clear ? clear.top : at.y - h / 2;
  return (
    <div className="pa-smoke pa-cast pa-rise" style={{ top: topAt, minHeight: h, ...side }} role="group" aria-label={`${verb} ${object.name}`}>
      <p className="play-caps pa-tag">{hold ? `${verb}, keeping priority` : byHand ? `${verb}, paying by hand` : `${verb} this?`}</p>
      <p className="pa-name">
        {object.name} {object.manaCost && <ManaCost cost={object.manaCost} className="pa-cost" />}
      </p>
      {rules && !narrow && (
        <p className="pa-rules">
          <ManaText text={rules} />
        </p>
      )}
      <div className="pa-answers" style={narrow ? { justifyContent: "flex-end" } : undefined}>
        <Act keys="Esc" onClick={onCancel}>
          Cancel
        </Act>
        <Act main keys="Enter" onClick={onCast}>
          {verb}
        </Act>
      </div>
    </div>
  );
}

/** Undo while a spell is being cast: beside the card on its way, the same as Cancel in the lower band. */
export function UndoAt({ at, onUndo, keep }: { at: Anchor; onUndo: () => void; keep?: KeepOff }) {
  // Beside the card on whichever side covers none of the player's permanents.
  const place = keep ? besideClear(anchorBox(at), { width: 110, height: 44 }, keep.obstacles, keep.bounds, { gap: 12 }) : { left: at.x + at.w / 2 + 12, top: at.y - 22 };
  return (
    <div className="pa-smoke pa-undo" style={{ left: place.left, top: place.top }}>
      <Act keys="Esc" onClick={onUndo}>
        Undo
      </Act>
    </div>
  );
}

/**
 * A choice opened at the card it is about. Mana colours stand in an arc over the card; any other choice is a short
 * list beside it, all its options at once ("choose one or more" in one picker, with a count per mode when a mode can
 * be chosen more than once).
 */
export function ChoiceAt({ prompt, selection, change, answer, cancel, at, screen, about, keep, seat }: { /** The player, whose own types a long choice puts first. */ seat?: Seat | null; prompt: Extract<Prompt, { kind: "choice" }>; selection: Selection; change: (patch: Partial<Selection>) => void; answer: (answer: Answer) => void; cancel: () => void; at: Anchor; screen: { width: number; height: number; top: number; bottom: number }; about?: { tag: string; name: string; owner: string } | null; keep?: KeepOff }) {
  // One at most: a click answers. A colour of mana for Command Tower or Arcane Signet comes as "up to one" and cancellable.
  const single = prompt.max === 1 && prompt.min <= 1;
  const colours = single && prompt.options.every((option) => manaColourOf(option.label) !== null);
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 320, h: 200 });
  useEffect(() => {
    const element = box.current;
    if (element && (Math.abs(element.offsetWidth - size.w) > 2 || Math.abs(element.offsetHeight - size.h) > 2)) setSize({ w: element.offsetWidth, h: element.offsetHeight });
  });
  if (colours) {
    // Over the card as a rule; wider, or under it, where the arc would cover another source the player may tap.
    const others = (keep?.obstacles ?? []).filter((one) => !(at.x > one.left && at.x < one.left + one.width && at.y > one.top && at.y < one.top + one.height));
    const over = arcPoints(at, prompt.options.length, { width: screen.width, top: screen.top });
    const wide = arcPoints({ ...at, h: at.h * 2.1 }, prompt.options.length, { width: screen.width, top: screen.top });
    // Under it: mirrored, and a little further, so the orbs clear the card's own row.
    const under = over.map((point) => ({ x: point.x, y: at.y + (at.y - point.y) + 14 }));
    const points = firstClear([over, wide, under], 64, others);
    const flipped = points === under;
    // The question and Cancel, on one line on the far side of the orbs: where the orbs found room, it is clear too.
    const lineTop = flipped ? Math.max(...points.map((point) => point.y)) + 38 : Math.min(...points.map((point) => point.y)) - 80;
    if (!keep)
      return (
        <div className="pa-arc" role="group" aria-label={cleanLabel(prompt.text) || "Choose a colour"}>
          <p className="pa-smoke pa-arc-words play-caps" style={{ left: at.x, top: Math.min(...points.map((point) => point.y)) - 52 }}>
            {cleanLabel(prompt.text) || "Choose a colour"}
          </p>
          {prompt.options.map((option, index) => {
            const colour = manaColourOf(option.label)!;
            return (
              <button key={option.key} type="button" className="pa-orb pa-rise" style={{ left: points[index].x, top: points[index].y, animationDelay: `${index * 30}ms` }} onClick={() => answer({ kind: "choice", keys: [option.key] })} aria-label={COLOUR_NAMES[colour]} aria-keyshortcuts={`${index + 1}`}>
                <ManaCost cost={`{${colour}}`} className="pa-orb-mana" />
                <Key>{`${index + 1}`}</Key>
              </button>
            );
          })}
          {prompt.cancellable && (
            <div className="pa-smoke pa-arc-cancel" style={{ left: at.x, top: at.y + at.h / 2 + 8 }}>
              <Act keys="Esc" onClick={cancel}>
                Cancel
              </Act>
            </div>
          )}
        </div>
      );
    return (
      <div className="pa-arc" role="group" aria-label={cleanLabel(prompt.text) || "Choose a colour"}>
        <div className="pa-smoke pa-arc-words pa-arc-line" style={{ left: points.reduce((sum, point) => sum + point.x, 0) / points.length, top: lineTop }}>
          <span className="play-caps">{cleanLabel(promptLines(prompt.text).title) || "Choose a colour"}</span>
          {prompt.cancellable && (
            <Act keys="Esc" onClick={cancel}>
              Cancel
            </Act>
          )}
        </div>
        {prompt.options.map((option, index) => {
          const colour = manaColourOf(option.label)!;
          return (
            <button key={option.key} type="button" className="pa-orb pa-rise" style={{ left: points[index].x, top: points[index].y, animationDelay: `${index * 30}ms` }} onClick={() => answer({ kind: "choice", keys: [option.key] })} aria-label={COLOUR_NAMES[colour]} aria-keyshortcuts={`${index + 1}`}>
              <ManaCost cost={`{${colour}}`} className="pa-orb-mana" />
              <Key>{`${index + 1}`}</Key>
            </button>
          );
        })}
      </div>
    );
  }
  const bounds = { left: 10, top: screen.top + 6, width: screen.width - 20, height: screen.height - screen.bottom - screen.top - 12 };
  const place = keep ? besideClear(anchorBox(at), { width: size.w, height: size.h }, keep.obstacles, bounds) : besideAnchor(at, size, screen);
  const ready = answerFor(prompt, selection);
  const counts = keyCounts(selection.keys);
  const full = selection.keys.length >= prompt.max;
  const howMany = single ? "Choose one" : prompt.repeats ? `Choose ${prompt.max}. A mode may be chosen more than once.` : prompt.min === prompt.max ? `Choose ${prompt.min}` : prompt.min <= 0 ? `Choose up to ${prompt.max}` : `Choose ${prompt.min} to ${prompt.max}`;
  return (
    <div ref={box} className="pa-smoke pa-choice pa-rise" style={{ left: place.left, top: place.top }} role="group" aria-label={cleanLabel(prompt.text)}>
      {/* About the spell in the spotlight: its words beside the card are this, so they are said here once. */}
      {about && <p className="play-caps pa-tag">{[about.tag, about.name, about.owner].filter(Boolean).join(" · ")}</p>}
      <p className="pa-name">
        {/* The first line: the engine puts the card's name on the next one, and the card is right here. */}
        <ManaText text={cleanLabel(promptLines(prompt.text).title)} />
      </p>
      <p className="play-caps pa-tag">{single ? howMany : `${howMany} · Chosen ${selection.keys.length} of ${prompt.max}`}</p>
      {prompt.options.length >= LONG_CHOICE && !prompt.repeats ? (
        <LongChoice prompt={prompt} seat={seat} chosen={selection.keys} optionClass="pa-option" listClass="pa-options" onOption={(key) => (single ? answer({ kind: "choice", keys: [key] }) : change({ keys: chooseKey(prompt, selection.keys, key) }))} />
      ) : (
      <ul className="pa-options">
        {prompt.options.map((option, index) => {
          const on = selection.keys.includes(option.key);
          const words = <ManaText text={cleanLabel(option.label)} />;
          if (prompt.repeats && !single) {
            const count = counts[option.key] ?? 0;
            return (
              <li key={option.key} className="pa-option" data-on={count > 0 || undefined}>
                <span className="play-opt-key" aria-hidden>
                  {index < 9 ? index + 1 : ""}
                </span>
                <span className="min-w-0 flex-1">{words}</span>
                <Stepper value={count} min={0} max={count + (full ? 0 : 1)} onChange={(value) => change({ keys: setKeyCount(selection.keys, option.key, value, prompt.max) })} label={cleanLabel(option.label)} />
              </li>
            );
          }
          return (
            <li key={option.key}>
              <button type="button" className="pa-option" aria-pressed={single ? undefined : on} data-on={on || undefined} onClick={() => (single ? answer({ kind: "choice", keys: [option.key] }) : change({ keys: chooseKey(prompt, selection.keys, option.key) }))}>
                <span className="play-opt-key" aria-hidden>
                  {index < 9 ? index + 1 : ""}
                </span>
                <span className="min-w-0 flex-1 text-left">{words}</span>
              </button>
            </li>
          );
        })}
      </ul>
      )}
      <div className="pa-answers">
        {prompt.cancellable && (
          <Act keys="Esc" onClick={cancel}>
            Cancel
          </Act>
        )}
        {!single && (
          <Act main keys="Enter" disabled={!ready} onClick={() => ready && answer(ready)}>
            {selection.keys.length === 0 && prompt.min <= 0 ? "Choose none" : "Confirm"}
          </Act>
        )}
      </div>
    </div>
  );
}

/** The words of the spell or ability in the spotlight, beside it: what it is, whose, what it does, what it aims at. */
export function SpotWords({ object, tag, owner, targets, at, narrow, resolved, below }: { object: GameObject; tag: string; owner: string; targets: string[]; at: { left: number; top: number; width: number }; narrow: boolean; resolved: boolean; below: number }) {
  const rules = object.rulesText ? cleanLabel(object.rulesText) : "";
  return (
    <div className="pa-smoke pa-spot-words" data-resolved={resolved || undefined} style={{ left: at.left, top: at.top, width: at.width }} aria-live="polite">
      <p className="play-caps pa-tag">
        {resolved ? "Resolved" : tag} · {owner}
      </p>
      <p className="pa-name">{object.name || "A face-down card"}</p>
      {rules && (
        <p className="pa-rules" style={narrow ? { WebkitLineClamp: 3 } : undefined}>
          <ManaText text={rules} />
        </p>
      )}
      {targets.length > 0 && <p className="play-caps pa-targets">Targets · {targets.join(", ")}</p>}
      {below > 0 && <p className="play-caps pa-below">{below === 1 ? "1 more on the stack under it" : `${below} more on the stack under it`}</p>}
    </div>
  );
}

/** What resolved stays a moment where it was: its picture alone. */
export function SpotLinger({ object, card, still = false }: { object: GameObject; card: { x: number; y: number; w: number; h: number }; still?: boolean }) {
  if (!object.image?.normal) return null;
  return (
    <div className="pa-linger" data-still={still || undefined} style={{ left: card.x - card.w / 2, top: card.y - card.h / 2, width: card.w, height: card.h }}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={object.image.normal} alt="" draggable={false} />
    </div>
  );
}

/** A trigger, or another player's spell, said for a moment under the top band. */
export function Banner({ news, owner, top, ms }: { news: Announcement; owner: string; top: number; /** How long it stays (the table's timer): its fade runs over the same time. */ ms?: number }) {
  const tag = news.tag === "Cast" ? "Cast" : news.tag === "Response" ? "In response" : news.tag === "Trigger" ? "Trigger" : "Trigger resolved";
  return (
    <div className="pa-banner" data-brief={news.tag === "Resolved" || undefined} style={ms ? { top, animationDuration: `${ms}ms` } : { top }} role="status">
      <span className="play-caps pa-tag">{tag}</span>
      <span className="pa-banner-name">{news.object.name || "A face-down card"}</span>
      <span className="play-caps pa-tag">{owner}</span>
    </div>
  );
}

/** "Ask to take back", for a few seconds after the player's own spell resolved. Honest about what it does. */
export function TakeBack({ name, ms, since, canAsk, why, onAsk, onPass, style }: { name: string; ms: number; since: number; canAsk: boolean; /** Why it cannot be asked now, in the player's words (liveness.takeBackWhy): when it can be later, or that it cannot. */ why?: string | null; onAsk: () => void; onPass: () => void; style: React.CSSProperties }) {
  const [now, setNow] = useState(() => Date.now());
  // The drain runs once from what is left when shown: its length never changes mid-way.
  const [drain] = useState(() => Math.max(0, since + ms - Date.now()));
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(timer);
  }, []);
  const left = secondsLeft({ name, turn: 0, key: since }, now, ms);
  return (
    <div className="pa-smoke pa-takeback pa-rise" style={style} role="group" aria-label="Ask to take back">
      <p className="pa-rules">
        {name} resolved. Taking it back returns the game to the start of this turn, and everyone must agree.
        {!canAsk && ` ${why ?? "You can ask when you have priority."}`}
      </p>
      <div className="pa-answers">
        <span className="pa-count" aria-live="off">
          {left}s
        </span>
        <Act onClick={onPass} keys={canAsk ? "Space" : undefined}>
          Pass
        </Act>
        <Act main disabled={!canAsk} onClick={onAsk}>
          Ask to take back
        </Act>
      </div>
      <span className="pa-drain" style={{ animationDuration: `${drain}ms` }} />
    </div>
  );
}

/** The count for a pile that can attack, kept beside the pile as it is drawn. */
export function PileAttackAt({ stage, anchorId, count, max, name, onChange }: { stage: Locator | null; anchorId: ObjectId; count: number; max: number; name: string; onChange: (count: number) => void }) {
  const at = useAnchor(stage, anchorId);
  return at ? <PileAttack at={at} count={count} max={max} name={name} onChange={onChange} /> : null;
}

/** How many tokens of a pile attack: a count, beside the pile. */
export function PileAttack({ at, count, max, name, onChange }: { at: Anchor; count: number; max: number; name: string; onChange: (count: number) => void }) {
  return (
    <div className="pa-smoke pa-pile" style={{ left: at.x, top: at.y + at.h / 2 + 4 }} role="group" aria-label={`Attack with ${name}`}>
      <span className="play-caps pa-tag">Attack with</span>
      <Stepper value={count} min={0} max={max} onChange={onChange} label={name} />
      <span className="play-caps pa-tag">of {max}</span>
    </div>
  );
}

/** The card being carried out of the hand, under the pointer. */
export function CarryGhost({ object, x, y, w, over }: { object: GameObject; x: number; y: number; w: number; over: boolean }) {
  return (
    <div className="pa-ghost" data-over={over || undefined} style={{ left: x - w / 2, top: y - w * 0.7, width: w, height: w * 1.4 }}>
      {object.image?.normal && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={object.image.normal} alt="" draggable={false} />
      )}
      <span className="play-caps pa-ghost-words">{over ? "Release to play" : "Back to the hand"}</span>
    </div>
  );
}
