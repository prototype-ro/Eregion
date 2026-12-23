"use client";

/*
 * The opening hands (lib/play/mulligan.ts): the owner's variant "A. Fan" from /dev/mulligan-lab, without the commander
 * beside it. The seven held up in an arc over the dimmed battlefield (two arcs on a phone held upright), the card
 * under the pointer or the keys rising; Keep and Mulligan with the counts the prompt gives; cards for the bottom
 * dropping out of the arc with a lit tab; the others' progress under the top band; the opening-hand question; then
 * the kept cards fly down into the hand.
 *
 * Keys: K keep, M mulligan, arrows or 1 to 7 move, Space or the number chooses a card for the bottom, Enter confirms,
 * Y and N answer the opening-hand question. Everything has a button too.
 */

import { useEffect, useMemo, useState, type CSSProperties } from "react";
import type { HandSlot } from "@/lib/play/layout";
import { FAN_RATIO, fanBox, fanPoses, mulliganWords, otherWords, type MulliganView } from "@/lib/play/mulligan";
import type { Answer, GameObject } from "@/lib/play/protocol";
import { Act } from "./PromptBar";
import "./play-actions.css";

interface Props {
  view: MulliganView;
  promptId: string | null;
  width: number;
  height: number;
  top: number;
  answer: (answer: Answer) => void;
  /** The game has begun: the kept cards fly to these places in the hand, then the screen goes. */
  flyTo?: HandSlot[] | null;
  narrow: boolean;
}

export function Mulligan({ view, promptId, width, height, top, answer, flyTo, narrow }: Props) {
  const [focus, setFocus] = useState(-1);
  /** Cards chosen for the bottom, in the order chosen. */
  const [bottom, setBottom] = useState<string[]>([]);
  // A new question starts afresh.
  useEffect(() => {
    setBottom([]);
    setFocus(-1);
  }, [promptId]);

  const hand = view.hand;
  const order = useMemo(() => hand.map((card) => bottom.indexOf(card.id)), [hand, bottom]);
  const box = useMemo(() => ({ ...fanBox(width, height), top: top + (narrow ? 34 : 40) }), [width, height, top, narrow]);
  const poses = fanPoses(box, hand.length, view.moment === "bottom" || view.moment === "waiting" || view.moment === "reveal" ? order : [], focus, view.moment);
  const words = mulliganWords(view, bottom.length);
  const need = view.need;

  const toggle = (index: number) => {
    if (view.moment !== "bottom") return;
    const id = hand[index]?.id;
    if (!id) return;
    setBottom((current) => (current.includes(id) ? current.filter((one) => one !== id) : current.length < need ? [...current, id] : current));
  };
  const send = {
    keep: () => answer({ kind: "mulligan", keep: true }),
    mulligan: () => view.canMulligan && answer({ kind: "mulligan", keep: false }),
    bottom: () => bottom.length === need && answer({ kind: "pick", ids: bottom }),
    yes: () => answer({ kind: "yesNo", value: true }),
    no: () => answer({ kind: "yesNo", value: false }),
  };

  // The screen's own keys. The table leaves the keyboard to it while it is up.
  useEffect(() => {
    if (flyTo) return;
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target && ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName)) return;
      if (event.metaKey || event.ctrlKey || event.altKey || event.repeat) return;
      const key = event.key.toLowerCase();
      const onButton = target && ["BUTTON", "A"].includes(target.tagName) && !target.classList.contains("pm-card");
      const moment = view.moment;
      if (key === "arrowright" || key === "arrowleft") {
        event.preventDefault();
        setFocus((at) => (at < 0 ? 0 : (at + (key === "arrowright" ? 1 : -1) + hand.length) % hand.length));
        return;
      }
      if (/^[1-9]$/.test(key) && Number(key) <= hand.length) {
        event.preventDefault();
        setFocus(Number(key) - 1);
        if (moment === "bottom") toggle(Number(key) - 1);
        return;
      }
      if (moment === "keep" && (key === "k" || key === "m")) {
        event.preventDefault();
        return key === "k" ? send.keep() : send.mulligan();
      }
      if (moment === "bottom" && event.code === "Space" && !onButton && focus >= 0) {
        event.preventDefault();
        return toggle(focus);
      }
      if (moment === "bottom" && key === "enter" && !onButton) {
        event.preventDefault();
        return send.bottom();
      }
      if (moment === "reveal" && (key === "y" || key === "n")) {
        event.preventDefault();
        return key === "y" ? send.yes() : send.no();
      }
      if (key === "escape") setFocus(-1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const others = view.others;
  return (
    <div className="pm-screen" data-fly={flyTo ? "true" : undefined} style={{ "--pm-top": `${top}px` } as CSSProperties}>
      {/* The others, under the top band: where each one is, and who plays first. */}
      <div className="pm-others play-caps" style={{ top: top + 2 }} aria-live="polite">
        {view.first && <span className="pm-first">{view.first.you ? "You play first" : `${view.first.name} plays first`}</span>}
        {others.map((other) => (
          <span key={other.id} data-state={other.state}>
            <span className="pm-other-name">{other.name}</span> {otherWords(other, narrow)}
          </span>
        ))}
      </div>

      {hand.map((card, index) => {
        const fly = flyTo?.find((slot) => slot.id === card.id);
        const pose = poses[index];
        if (!pose) return null;
        const chosen = order[index] >= 0;
        const p = fly ? { x: fly.x, y: fly.y, w: fly.w, rot: (fly.lean * 180) / Math.PI, scale: 1, dim: 0, gone: false, z: 10 + index, lift: 0.1 } : pose;
        return (
          <FanCard
            key={card.id}
            card={card}
            x={p.x}
            y={p.y}
            w={p.w}
            rot={p.rot}
            scale={p.scale}
            z={p.z}
            dim={p.dim}
            lift={p.lift}
            gone={(flyTo ? !fly : p.gone) || false}
            delay={flyTo ? index * 0.04 : 0}
            pressed={view.moment === "bottom" ? chosen : undefined}
            tab={view.moment === "bottom" && chosen ? `Bottom ${order[index] + 1}` : null}
            onClick={() => {
              setFocus(index);
              toggle(index);
            }}
            onEnter={() => setFocus(index)}
            onLeave={() => setFocus((at) => (at === index ? -1 : at))}
          />
        );
      })}

      {/* The question, under the fan. */}
      {!flyTo && (
        <div className="pm-ask" style={{ height: box.bottom }} role="group" aria-label={words.title}>
          <h2 className="pm-title">{words.title}</h2>
          {words.details.map((line) => (
            <p key={line} className="pm-detail">
              {line}
            </p>
          ))}
          <div className="pm-answers">
            {view.moment === "keep" && (
              <>
                <Act keys="M" disabled={!view.canMulligan} onClick={send.mulligan}>
                  {words.mulligan}
                </Act>
                <Act main keys="K" onClick={send.keep}>
                  {words.keep}
                </Act>
              </>
            )}
            {view.moment === "bottom" && (
              <Act main keys="Enter" disabled={bottom.length !== need} onClick={send.bottom}>
                {words.confirm}
              </Act>
            )}
            {view.moment === "reveal" && (
              <>
                <Act keys="N" onClick={send.no}>
                  No
                </Act>
                <Act main keys="Y" onClick={send.yes}>
                  Yes
                </Act>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function FanCard({ card, x, y, w, rot, scale, z, dim, lift, gone, delay, pressed, tab, onClick, onEnter, onLeave }: { card: GameObject; x: number; y: number; w: number; rot: number; scale: number; z: number; dim: number; lift: number; gone: boolean; delay: number; pressed?: boolean; tab: string | null; onClick: () => void; onEnter: () => void; onLeave: () => void }) {
  const h = w * FAN_RATIO;
  const style = {
    width: w,
    height: h,
    zIndex: z,
    transform: `translate3d(${x - w / 2}px, ${y - h / 2}px, 0) rotate(${rot}deg) scale(${scale})`,
    transitionDelay: `${delay}s`,
    "--lift": lift,
    "--dim": dim,
  } as CSSProperties;
  const picture = card.image?.normal ?? null;
  return (
    <button type="button" className="pm-card" style={style} data-gone={gone || undefined} aria-pressed={pressed} aria-label={card.name} tabIndex={gone ? -1 : 0} onClick={onClick} onPointerEnter={onEnter} onPointerLeave={onLeave} onFocus={onEnter}>
      <span className="pm-face">
        {picture ? (
          // eslint-disable-next-line @next/next/no-img-element -- Scryfall pictures, as the table loads them
          <img src={w < 120 ? picture.replace("/normal/", "/small/") : picture} alt="" draggable={false} decoding="async" />
        ) : (
          <span className="pm-blank">{card.name}</span>
        )}
      </span>
      {tab && (
        <span className="pm-tab play-caps" data-lit="true">
          {tab}
        </span>
      )}
    </button>
  );
}
