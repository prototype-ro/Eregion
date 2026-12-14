"use client";

import { ArrowLeftIcon, DotsThreeIcon, ScrollIcon } from "@phosphor-icons/react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { t } from "@/lib/play/copy";
import { PHASES, type Phase, type SeatId, type TableState } from "@/lib/play/protocol";
import type { LogLine } from "@/lib/play/session";
import { btn, stdIcon } from "@/lib/ui";

const PHASE_NAMES: Record<Phase, string> = { beginning: "Begin", main1: "Main", combat: "Combat", main2: "Main 2", ending: "End" };

interface TopBarProps {
  state: TableState | null;
  narrow: boolean;
  exitHref: string;
  lastLog: string | null;
  linkNote: string | null;
  canConcede: boolean;
  onLog: () => void;
  onConcede: () => void;
  onResync: () => void;
  onUndo: () => void;
  /** Absent when this table has no look panel to open. */
  onLook?: () => void;
  /** Whether the other players' playmats are drawn. */
  mats: boolean;
  onMats: () => void;
  /** Whether the view goes by itself to where the game asks for something. */
  follow: boolean;
  onFollow: () => void;
}

/** Turn, phase and step, and the few things that are not part of a move: the log, resync, concede, leave. */
export function TopBar({ state, narrow, exitHref, lastLog, linkNote, canConcede, onLog, onConcede, onResync, onUndo, onLook, mats, onMats, follow, onFollow }: TopBarProps) {
  const [menu, setMenu] = useState(false);
  const [sure, setSure] = useState(false);
  const active = state?.seats.find((seat) => seat.id === state.activeSeat);
  useEffect(() => {
    if (!menu) setSure(false);
  }, [menu]);
  return (
    <header className="absolute inset-x-0 top-0 z-20 border-b border-line bg-[color-mix(in_srgb,var(--bg)_82%,transparent)] backdrop-blur-md">
      <div className={`flex items-center gap-2 ${narrow ? "h-11 px-1.5" : "h-[52px] px-4"}`}>
        <Link href={exitHref} className={stdIcon()} aria-label={t("control.leaveTable.label")}>
          <ArrowLeftIcon size={18} />
        </Link>
        {!narrow && <span className="pr-3 font-display text-[28px] leading-none">Eregion</span>}
        <div className="flex min-w-0 flex-1 items-center gap-3">
          {state && (state.stage === "pregame" || !state.phase) && (
            <>
              <span className="flex-none rounded-full border border-accent-text bg-accent px-2.5 py-1.5 text-[11px] leading-none font-semibold text-on-accent">{t("step.pregame.name")}</span>
              {!narrow && <span className="min-w-0 truncate font-mono text-[12px] text-muted">{t("step.pregame.hint")}</span>}
            </>
          )}
          {state && state.stage !== "pregame" && state.phase && (
            <>
              <span className="flex-none font-mono text-[13px] text-muted">
                Turn <span className="text-ink">{state.turn}</span>
              </span>
              <ol className="flex flex-none items-center gap-1" aria-label={`Phase: ${PHASE_NAMES[state.phase]}`}>
                {PHASES.map((phase) => {
                  const on = phase === state.phase;
                  return (
                    <li
                      key={phase}
                      aria-current={on ? "step" : undefined}
                      className={`rounded-full border text-[11px] leading-none transition-colors ${on ? "border-accent-text bg-accent px-2.5 py-1.5 font-semibold text-on-accent" : narrow ? "size-2 border-line bg-[color-mix(in_srgb,var(--text)_14%,transparent)]" : "border-line px-2.5 py-1.5 text-muted"}`}
                    >
                      {on || !narrow ? PHASE_NAMES[phase] : <span className="sr-only">{PHASE_NAMES[phase]}</span>}
                    </li>
                  );
                })}
              </ol>
              <span className="min-w-0 truncate font-mono text-[12px] text-muted">
                {state.step}
                {!narrow && active ? ` · ${active.name}` : ""}
              </span>
            </>
          )}
        </div>
        {linkNote && <span className="flex-none font-mono text-[11px] text-danger">{linkNote}</span>}
        {narrow && (
          <button type="button" className={stdIcon()} onClick={onLog} aria-label={t("control.gameLog.label")}>
            <ScrollIcon size={18} />
          </button>
        )}
        <div className="relative">
          <button type="button" className={stdIcon()} onClick={() => setMenu((open) => !open)} aria-expanded={menu} aria-haspopup="menu" aria-label={t("control.tableMenu.label")}>
            <DotsThreeIcon size={22} weight="bold" />
          </button>
          {menu && (
            <>
              <button type="button" className="fixed inset-0 cursor-default" onClick={() => setMenu(false)} aria-label="Close menu" tabIndex={-1} />
              <div role="menu" className="play-panel play-rise absolute top-full right-0 mt-1.5 flex w-56 flex-col gap-1 !rounded-2xl p-2">
                {onLook && (
                  <button type="button" role="menuitem" className={`${btn.quiet} !justify-start`} onClick={() => (setMenu(false), onLook())}>
                    Table look
                  </button>
                )}
                <button type="button" role="menuitemcheckbox" aria-checked={mats} className={`${btn.quiet} !justify-between`} onClick={onMats}>
                  Other playmats <span className="font-mono text-[12px] text-muted">{mats ? "on" : "off"}</span>
                </button>
                <button type="button" role="menuitemcheckbox" aria-checked={follow} className={`${btn.quiet} !justify-between`} onClick={onFollow}>
                  Follow the action <span className="font-mono text-[12px] text-muted">{follow ? "on" : "off"}</span>
                </button>
                <Link href="/play/help" target="_blank" role="menuitem" className={`${btn.quiet} !justify-start`} onClick={() => setMenu(false)}>
                  {t("help.title")}
                </Link>
                <button type="button" role="menuitem" className={`${btn.quiet} !justify-start`} onClick={() => (setMenu(false), onUndo())}>
                  Ask to undo
                </button>
                <button type="button" role="menuitem" className={`${btn.quiet} !justify-start`} onClick={() => (setMenu(false), onResync())}>
                  Refresh the table
                </button>
                {canConcede &&
                  (sure ? (
                    <button type="button" role="menuitem" className={btn.dangerSolid} onClick={() => (setMenu(false), onConcede())}>
                      Yes, concede
                    </button>
                  ) : (
                    <button type="button" role="menuitem" className={`${btn.danger} !justify-start`} onClick={() => setSure(true)}>
                      {t("control.concede.label")}
                    </button>
                  ))}
              </div>
            </>
          )}
        </div>
      </div>
      {narrow && (
        <p className="h-[22px] truncate border-t border-line px-3 font-mono text-[11px] leading-[21px] text-muted" aria-hidden>
          {lastLog ?? " "}
        </p>
      )}
    </header>
  );
}

/** The game log, newest at the bottom, kept scrolled there unless the reader has scrolled up. */
export function LogList({ log, seatName, you }: { log: LogLine[]; seatName: (id: SeatId) => string | null; you: SeatId | null }) {
  const box = useRef<HTMLOListElement>(null);
  const pinned = useRef(true);
  useEffect(() => {
    const element = box.current;
    if (element && pinned.current) element.scrollTop = element.scrollHeight;
  }, [log.length]);
  void seatName;
  return (
    <ol
      ref={box}
      className="play-scroll min-h-0 flex-1 text-[12px] leading-relaxed select-text"
      role="log"
      aria-label="Game log"
      onScroll={(event) => {
        const element = event.currentTarget;
        pinned.current = element.scrollHeight - element.scrollTop - element.clientHeight < 24;
      }}
    >
      {log.length === 0 && <li className="text-muted">Nothing has happened yet.</li>}
      {log.map((line) => (
        <li key={line.seq} className={line.seat === you ? "text-ink" : "text-muted"}>
          {line.text}
        </li>
      ))}
    </ol>
  );
}
