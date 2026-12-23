"use client";

import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CopyButton } from "@/components/CopyButton";
import { Nav } from "@/components/Nav";
import { DeckPicker } from "@/components/play/lobby/DeckPicker";
import { RulesChoice, RulesLine } from "@/components/play/lobby/RulesChoice";
import { EmptySeat, SeatCard } from "@/components/play/lobby/SeatCard";
import { TableLookPanel } from "@/components/play/look/TableLookPanel";
import { ApiError } from "@/lib/api";
import { loginUrl } from "@/lib/auth";
import { t } from "@/lib/play/copy";
import { tableUrl } from "@/lib/play/engines";
import { isLobbyMock, lobbyClient, lobbyPath, POLL_MS, ruleLevelOf, startBody, winnerNames, type Lobby, type LobbyDeck } from "@/lib/play/lobby";
import { deckBlockText, lobbyErrorText, type LobbyAttempt } from "@/lib/play/lobbyCopy";
import { btn, STD_TAG } from "@/lib/ui";

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** One line saying what the lobby is waiting for. */
function waitingFor(lobby: Lobby, isHost: boolean): string {
  const notReady = lobby.seats.filter((seat) => !seat.ready).length;
  if (lobby.seats.length < 2) return t("lobby.start.needTwo");
  if (deckBlockText(lobby.seats) !== null) return t("lobby.start.blocked");
  if (notReady === 1) return `${t("lobby.start.waitingFor", { player: lobby.seats.find((seat) => !seat.ready)?.displayName ?? "" })}.`;
  if (notReady > 0) return `Waiting for ${plural(notReady, "player")} to ready up.`;
  return isHost ? "Everyone is ready. Start when you like." : `Everyone is ready. ${t("lobby.start.hostOnly")}`;
}

function LobbyRoom() {
  const { code } = useParams<{ code: string }>();
  const router = useRouter();
  const mock = isLobbyMock(useSearchParams());
  const client = useMemo(() => lobbyClient(mock), [mock]);

  const [lobby, setLobby] = useState<Lobby | null>(null);
  const [missing, setMissing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmLeave, setConfirmLeave] = useState(false);

  const [pickerOpen, setPickerOpen] = useState(false);
  const [lookOpen, setLookOpen] = useState(false);
  const [decks, setDecks] = useState<LobbyDeck[] | null>(null);
  const [decksError, setDecksError] = useState<string | null>(null);

  // The poller compares against the last version it showed, so an unchanged lobby costs no render.
  const shownVersion = useRef<number | null>(null);
  const inFlight = useRef(false);
  const triedJoin = useRef(false);
  const leaving = useRef(false);

  // Whether a deck can be played is worked out on every read (a deck fixed in another tab changes it), so it counts too.
  const shownDecks = useRef("");
  const show = useCallback((next: Lobby) => {
    const decks = JSON.stringify(next.seats.map((seat) => [seat.deckPlayable, seat.deckProblems]));
    if (shownVersion.current === next.version && shownDecks.current === decks) return;
    shownVersion.current = next.version;
    shownDecks.current = decks;
    setLobby(next);
  }, []);

  /** Refusals every call can meet. Returns true when it dealt with the error. */
  const handled = useCallback(
    (err: unknown): boolean => {
      if (!(err instanceof ApiError)) return false;
      if (err.status === 401) {
        router.replace(loginUrl());
        return true;
      }
      if (err.status === 404) {
        setMissing(true);
        return true;
      }
      if (err.status === 429) {
        setLoadError(t("lobby.error.tooManyTries"));
        return true;
      }
      return false;
    },
    [router],
  );

  const poll = useCallback(async () => {
    if (inFlight.current || leaving.current) return;
    inFlight.current = true;
    try {
      let next = await client.get(code);
      // A signed-in visitor who came by the link sits down without being asked, once.
      if (!triedJoin.current) {
        triedJoin.current = true;
        if (next.status === "open" && !next.seats.some((seat) => seat.you) && next.seats.length < next.maxSeats) {
          try {
            next = await client.join(code);
          } catch (err) {
            // Refused (removed by the host, or the last seat went a moment ago): still show the lobby, with the reason.
            if (!(err instanceof ApiError) || (err.status !== 403 && err.status !== 409)) throw err;
            setActionError(lobbyErrorText(err.status, err.message, "join"));
          }
        }
      }
      show(next);
      setLoadError(null);
    } catch (err) {
      if (!handled(err)) setLoadError(err instanceof ApiError ? lobbyErrorText(err.status, err.message, "load") : t("lobby.error.network"));
    } finally {
      inFlight.current = false;
    }
  }, [client, code, show, handled]);

  // Every 2 seconds while the tab is looked at; a hidden tab stops asking and catches up when it is shown again.
  useEffect(() => {
    void poll();
    let timer: ReturnType<typeof setInterval> | null = null;
    const start = () => {
      if (timer === null) timer = setInterval(() => void poll(), POLL_MS);
    };
    const stop = () => {
      if (timer !== null) clearInterval(timer);
      timer = null;
    };
    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        void poll();
        start();
      } else {
        stop();
      }
    };
    if (document.visibilityState === "visible") start();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      stop();
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [poll]);


  const mine = lobby?.seats.find((seat) => seat.you) ?? null;
  const isHost = mine !== null && lobby !== null && mine.userId === lobby.hostUserId;

  // The game started: everyone seated goes to the table.
  const game = lobby?.status === "started" ? lobby.game : null;
  const seatedCount = lobby?.seats.length ?? 0;
  useEffect(() => {
    if (!game || !mine) return;
    router.replace(tableUrl(game, { code, seats: seatedCount, mockLobby: mock }));
  }, [game, mine, seatedCount, code, mock, router]);

  /** Runs one change to the lobby and shows what comes back. */
  async function act(work: () => Promise<Lobby>, attempt: LobbyAttempt = "other"): Promise<boolean> {
    setBusy(true);
    setActionError(null);
    try {
      show(await work());
      return true;
    } catch (err) {
      if (!handled(err)) setActionError(err instanceof ApiError ? lobbyErrorText(err.status, err.message, attempt) : t("lobby.error.network"));
      // The refusal usually means the lobby moved on: show where it is now.
      void poll();
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function openPicker() {
    setPickerOpen(true);
    if (decks !== null) return;
    try {
      setDecks(await client.myDecks());
      setDecksError(null);
    } catch (err) {
      if (!handled(err)) setDecksError(err instanceof ApiError ? lobbyErrorText(err.status, err.message) : t("lobby.error.network"));
    }
  }

  async function leave() {
    setBusy(true);
    leaving.current = true;
    try {
      await client.leave(code);
      router.push(mock ? "/play?mock=1" : "/play");
    } catch (err) {
      leaving.current = false;
      setBusy(false);
      setConfirmLeave(false);
      if (!handled(err)) setActionError(err instanceof ApiError ? lobbyErrorText(err.status, err.message) : t("lobby.error.network"));
    }
  }

  const hubHref = mock ? "/play?mock=1" : "/play";

  if (missing || (lobby === null && loadError)) {
    return (
      <div className="shell">
        <Nav active="play" />
        <main id="main" tabIndex={-1} className="pb-24">
          <h1 className="pt-16 pb-6 font-display text-[clamp(56px,9vw,120px)] leading-[0.9]">{missing ? "No such lobby" : "Lobby unavailable"}</h1>
          <p className="max-w-[60ch] pb-8 text-[17px] text-muted">{missing ? `${t("lobby.error.notFound")} Codes are case-sensitive.` : loadError}</p>
          <div className="flex flex-wrap gap-3">
            {!missing && (
              <button type="button" onClick={() => void poll()} className={btn.large.secondary}>
                Try again
              </button>
            )}
            <Link href={hubHref} className={btn.large.secondary}>
              {t("lobby.closed.back")}
            </Link>
          </div>
        </main>
      </div>
    );
  }

  if (lobby === null) {
    return (
      <div className="shell">
        <Nav active="play" />
        <main id="main" tabIndex={-1} className="pb-24">
          <p className="pt-16 text-muted">Opening the lobby...</p>
        </main>
      </div>
    );
  }

  const open = lobby.status === "open";
  const winners = winnerNames(lobby);
  const wonByMe = mine !== null && (lobby.result?.winners.includes(mine.seat) ?? false);
  const full = lobby.seats.length >= lobby.maxSeats;
  const allReady = lobby.seats.length >= 2 && lobby.seats.every((seat) => seat.ready);
  // A deck the table cannot play stops the start (the server refuses it too) and its player's ready.
  const deckBlock = open ? deckBlockText(lobby.seats) : null;
  const myDeckBlocked = mine?.deckPlayable === false;
  const canStart = isHost && open && allReady && deckBlock === null;
  // Seats are drawn by their number, so a seat somebody left stays where it was, shown as open.
  const slots = Array.from({ length: Math.max(lobby.maxSeats, ...lobby.seats.map((seat) => seat.seat + 1)) }, (_, index) => lobby.seats.find((seat) => seat.seat === index) ?? null);
  // One solid button at a time: the next thing this player should do.
  const primary: "start" | "deck" | "ready" | null = canStart ? "start" : mine && (!mine.deckId || myDeckBlocked) ? "deck" : mine && !mine.ready ? "ready" : null;

  return (
    <div className="shell">
      <Nav active="play" />

      <main id="main" tabIndex={-1} className="pb-24">
        <p className="pt-12">
          <Link href={hubHref} className="text-[13px] text-muted hover:text-ink">
            Play
          </Link>
        </p>
        <h1 className="pt-3 pb-5 font-display text-[clamp(56px,9vw,132px)] leading-[0.9] break-words">{lobby.name}</h1>

        <div className="flex flex-wrap items-center gap-2 pb-8">
          <span className={STD_TAG.plain}>{t(lobby.format === "commander" ? "hub.start.format.commander" : "hub.start.format.freeform")}</span>
          <span className={`${STD_TAG.plain} font-mono`}>
            {lobby.seats.length}/{lobby.maxSeats} seated
          </span>
          {lobby.status === "closed" && <span className={STD_TAG.danger}>{t("lobby.status.closed")}</span>}
          {lobby.status === "started" && <span className={STD_TAG.accent}>{t("lobby.status.started")}</span>}
          {mock && <span className={STD_TAG.plain}>Practice lobby, this browser only</span>}
        </div>

        {lobby.status === "closed" && lobby.result && (
          <section className="mb-10 flex flex-col items-start gap-3 rounded-card border border-accent-text p-6 sm:p-8" aria-label={t("over.title")}>
            <p className="font-mono text-xs tracking-[0.18em] text-muted uppercase">{t("over.title")}</p>
            <h2 className="font-display text-[clamp(44px,7vw,84px)] leading-[0.95] break-words">
              {winners.length === 0 ? t("over.draw") : wonByMe ? t("over.youWon") : winners.length === 1 ? t("over.winner", { player: winners[0] }) : `${winners.join(" and ")} win`}
            </h2>
            {mine && !wonByMe && winners.length > 0 && <p className="text-[17px] text-muted">{t("over.youLost")}</p>}
            <p className="font-mono text-[13px] text-muted">
              Finished <time dateTime={lobby.result.finishedAt}>{new Date(lobby.result.finishedAt).toLocaleString()}</time>
            </p>
            <Link href={hubHref} className={`${btn.large.secondary} mt-2`}>
              {t("lobby.closed.back")}
            </Link>
          </section>
        )}

        {lobby.status === "closed" && !lobby.result && (
          <div className="mb-10 flex flex-col items-start gap-4 rounded-card border border-line p-6 sm:p-8">
            <h2 className="font-display text-[44px] leading-none">{t("lobby.closed.title")}</h2>
            <p className="text-[17px]">{t("lobby.closed.body")} The host left, or nobody touched it for a long while.</p>
            <Link href={hubHref} className={btn.large.secondary}>
              {t("lobby.closed.back")}
            </Link>
          </div>
        )}

        {lobby.status === "started" && (
          <div className="mb-10 flex flex-col items-start gap-4 rounded-card border border-line p-6 sm:p-8">
            <p className="text-[17px]">{mine ? "The game has started. Taking you to the table..." : t("lobby.error.started")}</p>
            {mine && lobby.game ? (
              <Link href={tableUrl(lobby.game, { code, seats: lobby.seats.length, mockLobby: mock })} className={btn.large.primary}>
                Go to the table
              </Link>
            ) : (
              <div className="flex flex-wrap gap-3">
                {/* social: anyone with the code may watch a game in progress (public information only) */}
                {!mock && lobby.game?.engine === "xmage" && (
                  <Link href={`/play/w/${encodeURIComponent(code)}`} className={btn.large.primary}>
                    Watch the game
                  </Link>
                )}
                <Link href={hubHref} className={btn.large.secondary}>
                  {t("lobby.closed.back")}
                </Link>
              </div>
            )}
          </div>
        )}

        {open && (
          <section className="mb-10 flex flex-wrap items-center gap-x-8 gap-y-4 rounded-card border border-line p-6 sm:p-8" aria-label="Invite">
            <div className="min-w-0 flex-1 basis-64">
              <p className="text-sm text-muted">{t("lobby.invite.label")}</p>
              <p className="mt-1 font-mono text-[clamp(28px,7.4vw,44px)] leading-none tracking-[0.14em] text-accent-text">{lobby.code}</p>
              <p className="mt-3 text-[13px] text-muted">{t("lobby.invite.hint")}</p>
            </div>
            <CopyButton label="Copy invite link" text={() => `${window.location.origin}${lobbyPath(lobby.code, mock)}`} className={btn.large.secondary} />
          </section>
        )}

        {/* manual mode: the rule level for actions by hand, chosen by the host until the start */}
        {open ? (
          <RulesChoice level={ruleLevelOf(lobby)} canChange={isHost} busy={busy} onChange={(level) => void act(() => client.setRules(code, level))} />
        ) : (
          lobby.status === "started" && <RulesLine level={ruleLevelOf(lobby)} />
        )}

        <section aria-labelledby="seats-title">
          <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2 pb-6">
            <h2 id="seats-title" className="font-display text-[44px] leading-none">
              Seats
            </h2>
            {open && (
              <p id="seats-waiting" className="text-[15px] text-muted" aria-live="polite">
                {waitingFor(lobby, isHost)}
              </p>
            )}
          </div>
          <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {slots.map((seat, index) =>
              seat ? (
                <SeatCard
                  key={seat.userId}
                  seat={seat}
                  host={seat.userId === lobby.hostUserId}
                  canKick={isHost && open && !seat.you}
                  busy={busy}
                  onKick={() => void act(() => client.kick(code, seat.userId))}
                  onLook={seat.you && open ? () => setLookOpen(true) : undefined}
                />
              ) : (
                <EmptySeat key={`empty-${index}`} number={index} />
              ),
            )}
          </ul>
        </section>

        {mock && open && client.addSimulatedGuest && (
          <div className="mt-8 flex flex-wrap items-center gap-3 rounded-[20px] border border-dashed border-line px-5 py-4">
            <p className="min-w-0 flex-1 basis-64 text-[13px] text-muted">
              Development only. The practice lobby has nobody else in it, so this seats a made-up player who picks a deck and readies. To try it with a real second player, open
              the invite link in another tab.
            </p>
            <button type="button" disabled={busy || full} onClick={() => void act(() => client.addSimulatedGuest!(code))} className={btn.secondary}>
              Add a simulated guest
            </button>
          </div>
        )}

        {open && !mine && (
          <div className="mt-10 flex flex-wrap items-center gap-4 rounded-card border border-line p-6 sm:p-8">
            <p className="min-w-0 flex-1 basis-64 text-[17px]">{full ? t("error.tableFull") : "You are not seated at this table."}</p>
            <button type="button" disabled={busy || full} onClick={() => void act(() => client.join(code), "join")} className={btn.large.primary}>
              Take a seat
            </button>
          </div>
        )}

        {actionError && (
          <p role="alert" className="mt-6 max-w-[70ch] rounded-2xl border border-danger-line bg-danger/10 px-4 py-3 text-sm text-ink">
            {actionError}
          </p>
        )}
        {loadError && (
          <p role="status" className="mt-6 text-[13px] text-muted">
            Lost touch with the lobby, trying again. {loadError}
          </p>
        )}

        {open && mine && deckBlock && (
          <p id="start-blocked" role="status" className="mt-8 max-w-[70ch] border-l-2 border-danger-line pl-4 text-[15px] leading-relaxed text-ink">
            {deckBlock}
            {isHost && ` ${t("lobby.start.blocked")}`}
          </p>
        )}

        {open && mine && (
          <div className="sticky bottom-4 z-10 mt-10">
            <div className="dock flex flex-wrap items-center gap-x-3 gap-y-3 rounded-card p-3 sm:rounded-full sm:p-2.5 sm:pl-6" style={{ "--dock-fill": "88%", "--dock-blur": "18px" } as React.CSSProperties}>
              <p className="hidden min-w-0 flex-1 basis-40 truncate text-[15px] sm:block">
                {mine.deckName ? (
                  <>
                    <span className="text-muted">Your deck </span>
                    <span className="font-semibold">{mine.deckName}</span>
                  </>
                ) : (
                  <span className="text-muted">Pick the deck you bring to this table</span>
                )}
              </p>
              <button type="button" disabled={busy} onClick={() => void openPicker()} className={primary === "deck" ? btn.large.primary : btn.large.secondary}>
                {mine.deckId ? "Change deck" : t("lobby.deck.choose")}
              </button>
              <button
                type="button"
                disabled={busy || !mine.deckId || (myDeckBlocked && !mine.ready)}
                aria-pressed={mine.ready}
                aria-describedby={myDeckBlocked ? "start-blocked" : undefined}
                onClick={() => void act(() => client.setSeat(code, { ready: !mine.ready }), "seat")}
                className={primary === "ready" ? btn.large.primary : btn.large.secondary}
              >
                {mine.ready ? t("lobby.ready.unset") : t("lobby.ready.set")}
              </button>
              {isHost && (
                <button
                  type="button"
                  disabled={busy || !canStart}
                  aria-describedby={canStart ? undefined : deckBlock ? "start-blocked" : "seats-waiting"}
                  onClick={() => void act(() => client.start(code, startBody(code, mock)), "start")}
                  className={primary === "start" ? btn.large.primary : btn.large.secondary}
                >
                  {busy && canStart ? t("lobby.starting") : "Start game"}
                </button>
              )}
              {confirmLeave ? (
                <>
                  {isHost && <span className="basis-full text-[13px] text-muted sm:basis-auto">{t("lobby.leaveHostConfirm")}</span>}
                  <button type="button" disabled={busy} onClick={() => void leave()} className={btn.large.dangerSolid}>
                    {isHost ? "Close it for everyone" : "Yes, leave"}
                  </button>
                  <button type="button" disabled={busy} onClick={() => setConfirmLeave(false)} className={btn.large.quiet}>
                    Stay
                  </button>
                </>
              ) : (
                <button type="button" disabled={busy} onClick={() => setConfirmLeave(true)} className={btn.large.quiet}>
                  {isHost ? "Close lobby" : t("lobby.leave")}
                </button>
              )}
            </div>
          </div>
        )}
      </main>

      {lookOpen && mine && (
        <TableLookPanel mock={mock} deckId={mine.deckId} deckName={mine.deckName} onClose={() => setLookOpen(false)} onChanged={() => void poll()} />
      )}

      <DeckPicker
        open={pickerOpen}
        decks={decks}
        current={mine?.deckId ?? null}
        error={decksError}
        onClose={() => setPickerOpen(false)}
        onPick={(deck) => {
          setPickerOpen(false);
          if (deck.id !== mine?.deckId) void act(() => client.setSeat(code, { deckId: deck.id }), "seat");
        }}
      />
    </div>
  );
}

export default function LobbyPage() {
  return (
    <Suspense fallback={null}>
      <LobbyRoom />
    </Suspense>
  );
}
