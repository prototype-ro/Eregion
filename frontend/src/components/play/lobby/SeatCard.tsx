"use client";

import Image from "next/image";
import { useState } from "react";
import { t } from "@/lib/play/copy";
import type { LobbySeat } from "@/lib/play/lobby";
import { deckProblemText } from "@/lib/play/lobbyCopy";
import { btn, STD_TAG } from "@/lib/ui";
import { MatThumb } from "../look/LookPreview";

const two = (n: number) => String(n + 1).padStart(2, "0");

/** The commander's art, or both partners side by side. Colour arrives when the seat is ready: until then it waits in grey. */
function SeatArt({ seat }: { seat: LobbySeat }) {
  const arts = seat.commanders.filter((commander) => commander.imageArtCrop);
  if (arts.length === 0) {
    return (
      <div className="dotted flex aspect-[16/9] items-center justify-center bg-surface" aria-hidden="true">
        <span className="font-mono text-[44px] leading-none text-muted/40">{two(seat.seat)}</span>
      </div>
    );
  }
  return (
    <div className="flex aspect-[16/9] gap-px bg-line">
      {arts.slice(0, 2).map((commander) => (
        <div key={commander.name} className="relative min-w-0 flex-1 overflow-hidden bg-surface">
          <Image
            src={commander.imageArtCrop as string}
            alt={commander.name}
            fill
            sizes="(max-width: 640px) 92vw, 420px"
            loading="eager"
            className={`object-cover transition-[filter] duration-700 motion-reduce:transition-none ${seat.ready ? "" : "grayscale contrast-[1.1] brightness-75"}`}
            style={{ objectPosition: "50% 30%" }}
          />
        </div>
      ))}
    </div>
  );
}

/** One taken seat: who sits there, what they bring, and whether they are ready. */
export function SeatCard({ seat, host, canKick, busy, onKick, onLook }: { seat: LobbySeat; host: boolean; canKick: boolean; busy: boolean; onKick: () => void; /** On your own seat: opens the Table look panel. */ onLook?: () => void }) {
  const [sure, setSure] = useState(false);
  return (
    <li
      className={`flex flex-col overflow-hidden rounded-card border bg-bg transition-[border-color,box-shadow] duration-500 motion-reduce:transition-none ${
        seat.ready ? "border-accent-text shadow-[0_0_44px_-18px_var(--accent-text)]" : "border-line"
      }`}
    >
      <SeatArt seat={seat} />
      <div className="flex flex-1 flex-col gap-3 p-5">
        <div className="flex items-center justify-between gap-3">
          <span className="font-mono text-xs tracking-[0.18em] text-muted uppercase">{t("lobby.seat.number", { number: two(seat.seat) })}</span>
          <span className={seat.ready ? STD_TAG.accent : STD_TAG.plain}>{seat.ready ? t("lobby.seat.ready") : seat.deckId ? t("lobby.seat.notReady") : t("lobby.seat.noDeck")}</span>
        </div>
        <div className="min-w-0">
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[20px] leading-tight font-semibold">
            <span className="min-w-0 break-words">{seat.displayName}</span>
            {seat.you && <span className="text-[13px] font-medium text-accent-text">{t("lobby.seat.you")}</span>}
            {host && <span className="text-[13px] font-medium text-muted">{t("lobby.seat.host")}</span>}
          </p>
          {seat.deckName ? (
            <>
              <p className="mt-2 break-words text-[15px] text-ink">{seat.deckName}</p>
              {seat.commanders.length > 0 && <p className="mt-0.5 break-words text-[13px] text-muted">{seat.commanders.map((commander) => commander.name).join(" and ")}</p>}
              {seat.deckPlayable === false && (
                <div className="mt-3 border-l-2 border-danger-line pl-3 text-[13px] leading-snug">
                  <p className="font-semibold text-danger">{t("lobby.deck.notPlayable")}</p>
                  <ul className="mt-1 flex flex-col gap-1 text-ink">
                    {(seat.deckProblems.length > 0 ? seat.deckProblems.map(deckProblemText) : [t("lobby.deck.problem.other")]).map((line) => (
                      <li key={line} className="break-words">
                        {line}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </>
          ) : (
            <p className="mt-2 text-[15px] text-muted">{t("lobby.seat.noDeck")}</p>
          )}
        </div>
        <div className="mt-auto flex items-center gap-3 pt-1">
          <MatThumb playmat={seat.playmat} sleeve={seat.sleeve} className="w-[108px] flex-none" />
          <p className="min-w-0 flex-1 text-[13px] leading-snug text-muted">
            <span className="block truncate">{seat.sleeve ? "Own sleeves" : "Eregion sleeves"}</span>
            <span className="block truncate">{seat.playmat ? "Own playmat" : "No playmat"}</span>
          </p>
        </div>
        {onLook && (
          <div>
            <button type="button" onClick={onLook} className={btn.secondary}>
              Table look
            </button>
          </div>
        )}
        {canKick && (
          <div className="pt-1">
            {sure ? (
              <div className="flex flex-col gap-2">
                <p className="text-[13px] text-muted">{t("lobby.seat.kickConfirm", { player: seat.displayName })}</p>
                <div className="flex flex-wrap gap-2">
                  <button type="button" disabled={busy} onClick={onKick} className={btn.dangerSolid}>
                    {t("lobby.seat.kick")}
                  </button>
                  <button type="button" disabled={busy} onClick={() => setSure(false)} className={btn.quiet}>
                    {t("prompt.cancel")}
                  </button>
                </div>
              </div>
            ) : (
              <button type="button" disabled={busy} onClick={() => setSure(true)} className={`${btn.quiet} -ml-4`}>
                {t("lobby.seat.kick")}
              </button>
            )}
          </div>
        )}
      </div>
    </li>
  );
}

/** A seat nobody has taken. */
export function EmptySeat({ number }: { number: number }) {
  return (
    <li className="flex min-h-[132px] flex-col justify-between rounded-card border border-dashed border-line p-5 sm:min-h-[220px]">
      <span className="font-mono text-xs tracking-[0.18em] text-muted uppercase">{t("lobby.seat.number", { number: two(number) })}</span>
      <div>
        <p className="text-[20px] leading-tight font-semibold text-muted">{t("lobby.seat.empty")}</p>
        <p className="mt-1 text-[13px] text-muted">Waiting for someone with the link</p>
      </div>
    </li>
  );
}
