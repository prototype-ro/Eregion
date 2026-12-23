"use client";

/*
 * The end of a game: who won, how long it took, each player's life turn by turn as one thin line, the facts that
 * mattered, and the rematch (same seats, same decks; everyone has to agree).
 */

import Link from "next/link";
import { useMemo } from "react";
import type { SeatId, TableState } from "@/lib/play/protocol";
import { rematchHref } from "@/lib/play/social/store";
import { curvePath, summarize } from "@/lib/play/social/summary";
import { W } from "@/lib/play/social/words";
import type { SocialHandle } from "./useSocial";

export function Summary({ social, state, winners, narrow, exitHref, headline }: { social: SocialHandle; state: TableState; winners: SeatId[]; narrow: boolean; exitHref: string; headline: string }) {
  const sum = useMemo(() => summarize(state, winners, social.history, social.you, social.endedAt ?? Date.now()), [state, winners, social.history, social.you, social.endedAt]);
  const rematch = social.state.rematch;
  const you = social.you;
  const voted = !!you && !!rematch?.votes.includes(you);
  const nameOf = (id: SeatId) => state.seats.find((seat) => seat.id === id)?.name ?? id;
  const missing = rematch ? rematch.needed.filter((id) => !rematch.votes.includes(id)) : [];
  const href = rematch?.status === "ready" && rematch.room && typeof window !== "undefined" ? rematchHref(rematch.room, window.location) : null;

  let again: React.ReactNode;
  if (href) {
    again = (
      <>
        <span>{W.rematchReady}</span>
        <a href={href} className="play-act" data-main="true">
          {you === null ? W.rematchWatch : W.rematchGo}
        </a>
      </>
    );
  } else if (rematch?.status === "starting") {
    again = <span role="status">{W.rematchStarting}</span>;
  } else if (you === null) {
    again = rematch && rematch.status === "open" ? <span className="play-dim">{W.rematchVotes(rematch.votes.length, rematch.needed.length)}</span> : null;
  } else if (!social.state.live) {
    // An adapter without the social channel cannot set up a rematch: offer none.
    again = null;
  } else {
    again = (
      <>
        {rematch?.status === "failed" && rematch.message && <span style={{ color: "var(--w-hot)" }}>{rematch.message}</span>}
        {voted ? (
          <>
            <span role="status">{missing.length > 0 ? W.rematchWaiting(missing.map(nameOf).join(", ")) : W.rematchStarting}</span>
            <button type="button" className="play-act" onClick={() => social.vote(false)}>
              {W.rematchCancel}
            </button>
          </>
        ) : (
          <>
            {rematch && rematch.status === "open" && rematch.votes.length > 0 && <span className="play-dim">{W.rematchVotes(rematch.votes.length, rematch.needed.length)}</span>}
            <button type="button" className="play-act" data-main="true" title={W.rematchHint} onClick={() => social.vote(true)}>
              {W.rematch}
            </button>
          </>
        )}
      </>
    );
  }

  // Each curve's box, in the SVG's own units; the line keeps its width whatever the box is drawn at.
  const CW = 160;
  const CH = 30;
  return (
    <div className="absolute inset-0 z-50 flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-label={W.overTitle} data-social="summary">
      <div className="absolute inset-0 bg-black/60" />
      <div className="play-panel play-rise play-summary relative text-center" data-narrow={narrow}>
        <p className="play-caps play-dim">{W.overTitle}</p>
        <h2 className="pt-3 text-[40px] leading-[1.05] font-extralight text-balance">{headline}</h2>
        <p className="play-caps play-dim pt-3">{W.turnsAndTime(sum.turns, sum.minutes)}</p>
        <ol className="play-summary-rows">
          {sum.seats.map((seat) => {
            const facts = [seat.outOn !== null && !seat.won ? W.outOn(seat.outOn) : null, seat.lowest < seat.life ? W.lowest(seat.lowest) : null, seat.commanderDamage > 0 ? W.commanderDamage(seat.commanderDamage) : null].filter(Boolean);
            return (
              <li key={seat.id} className="play-summary-row" data-won={seat.won}>
                <div className="min-w-0">
                  <p className="play-caps play-summary-name">
                    {seat.name}
                    {seat.you && <span className="play-dim"> · {W.you}</span>}
                  </p>
                  {facts.length > 0 && <p className="play-summary-facts">{facts.join(" · ")}</p>}
                </div>
                <span className="play-num play-summary-life">{seat.life}</span>
                <svg className="play-summary-curve" viewBox={`0 0 ${CW} ${CH}`} preserveAspectRatio="none" role="img" aria-label={W.lifeOverTurns(seat.name)}>
                  <line x1="0" x2={CW} y1={CH} y2={CH} />
                  <path d={curvePath(seat.curve, sum.top, CW, CH)} />
                </svg>
              </li>
            );
          })}
        </ol>
        <div className="play-summary-again">{again}</div>
        <div className="flex flex-wrap justify-center gap-x-8 pt-2">
          <button type="button" className="play-act" onClick={() => social.setSummaryOpen(false)}>
            {W.lookAtTable}
          </button>
          <Link href={exitHref} className="play-act">
            {W.backToPlay}
          </Link>
        </div>
      </div>
    </div>
  );
}
