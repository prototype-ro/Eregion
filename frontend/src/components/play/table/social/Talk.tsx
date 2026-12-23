"use client";

/*
 * Table talk: what the players say, with the game's log beside it. On a wide screen a sheet of the world's shadow at
 * the left, talk and log side by side; on a phone a sheet from the bottom with Talk, Log and People one at a time.
 * Every line is shown as text, never as markup.
 */

import { useEffect, useRef, useState } from "react";
import type { Seat, SeatId } from "@/lib/play/protocol";
import type { LogLine } from "@/lib/play/session";
import { CHAT_MAX, charCount } from "@/lib/play/social/store";
import { W } from "@/lib/play/social/words";
import { LogList } from "../Hud";
import type { SocialHandle } from "./useSocial";

export function TalkButton({ social }: { social: SocialHandle }) {
  if (!social.on) return null;
  const unread = social.state.unread;
  return (
    <button
      type="button"
      className="play-act"
      onClick={() => social.setOpen(!social.open)}
      aria-expanded={social.open}
      aria-label={unread > 0 ? `${W.talkLabel}, ${unread} new` : W.talkLabel}
      data-social="talk"
    >
      {W.talk}
      {unread > 0 && (
        <span
          className="play-num"
          style={{
            color: "var(--w-accent)",
            fontSize: "1.25em",
            letterSpacing: 0,
          }}
        >
          {unread > 99 ? "99" : unread}
        </span>
      )}
    </button>
  );
}

/** The address a friend opens to watch this game, or null where there is none (a practice table). */
export function watchLink(): string | null {
  if (typeof window === "undefined") return null;
  const query = new URLSearchParams(window.location.search);
  if (query.get("mock") === "1") return null;
  const match = window.location.pathname.match(/^\/play\/(?:t|w)\/([^/]+)/);
  const code =
    query.get("lobby") ?? (match ? decodeURIComponent(match[1]) : null);
  return code
    ? `${window.location.origin}/play/w/${encodeURIComponent(code)}`
    : null;
}

type Tab = "talk" | "log" | "people";

export function TalkPanel({
  social,
  log,
  seats,
  narrow,
  top,
  bottom,
  width,
  onClose,
}: {
  social: SocialHandle;
  log: LogLine[];
  seats: Seat[];
  narrow: boolean;
  top: number;
  bottom: string;
  width: number;
  onClose: () => void;
}) {
  const [tab, setTab] = useState<Tab>("talk");
  const you = social.you;
  const spectator = you === null;

  const talk = <TalkColumn social={social} narrow={narrow} />;
  const logColumn = (
    <div className="play-talk-col">
      {!narrow && <p className="play-caps play-dim flex-none pb-1">{W.log}</p>}
      <LogList log={log} you={you} />
    </div>
  );
  const people = (
    <People
      social={social}
      seats={seats}
      spectator={spectator}
      narrow={narrow}
    />
  );

  const head = (
    <div className="play-talk-head">
      {narrow ? (
        <div className="play-talk-tabs" role="tablist" aria-label={W.talkLabel}>
          {(["talk", "log", "people"] as const).map((key) => (
            <button
              key={key}
              type="button"
              role="tab"
              className="play-act"
              aria-selected={tab === key}
              aria-pressed={tab === key}
              onClick={() => setTab(key)}
            >
              {key === "talk" ? W.talk : key === "log" ? W.log : W.people}
            </button>
          ))}
        </div>
      ) : (
        <h2 className="play-caps">{W.talk}</h2>
      )}
      {!narrow && (
        <span className="play-caps play-dim">
          {social.state.spectators.length > 0
            ? W.watching(social.state.spectators.length)
            : W.nobodyWatching}
        </span>
      )}
      <span className="flex-1" />
      {!spectator && (
        <button
          type="button"
          className="play-act"
          title={W.pointHint}
          onClick={() => {
            social.setPointMode(true);
            onClose();
          }}
        >
          {W.point}
        </button>
      )}
      <button type="button" className="play-act" onClick={onClose}>
        {W.close}
      </button>
    </div>
  );

  if (narrow) {
    return (
      <div
        className="absolute inset-0 z-40 flex items-end"
        role="dialog"
        aria-modal="true"
        aria-label={W.talkLabel}
      >
        <button
          type="button"
          className="absolute inset-0 cursor-default bg-black/60"
          onClick={onClose}
          aria-label={W.close}
          tabIndex={-1}
        />
        <div
          className="play-talk play-rise relative flex h-[72%] w-full flex-col"
          data-narrow="true"
        >
          {head}
          <div className="flex min-h-0 flex-1 flex-col pt-1">
            {tab === "talk" ? talk : tab === "log" ? logColumn : people}
          </div>
        </div>
      </div>
    );
  }
  return (
    <aside
      className="play-talk play-rise"
      style={{ left: 0, top, bottom, width }}
      aria-label={W.talkLabel}
    >
      {head}
      <div className="play-talk-cols pt-1">
        {logColumn}
        {talk}
      </div>
      {people}
    </aside>
  );
}

function TalkColumn({
  social,
  narrow,
}: {
  social: SocialHandle;
  narrow: boolean;
}) {
  const [text, setText] = useState("");
  const [note, setNote] = useState<{ words: string; hot: boolean } | null>(
    null,
  );
  const box = useRef<HTMLOListElement>(null);
  const pinned = useRef(true);
  const field = useRef<HTMLInputElement>(null);
  const lines = social.state.chat.filter(
    (line) => line.from === null || !social.muted.includes(line.from),
  );
  const spectator = social.you === null;

  useEffect(() => {
    const element = box.current;
    if (element && pinned.current) element.scrollTop = element.scrollHeight;
  }, [lines.length]);
  // A wide screen puts the cursor in the field at once; a phone waits for a tap, so its keyboard does not jump up.
  useEffect(() => {
    if (!narrow) field.current?.focus({ preventScroll: true });
  }, [narrow]);
  const refused = social.state.refused;
  useEffect(() => {
    if (!refused) return;
    if (refused.reason === "slow")
      setNote({
        words: W.slow(Math.max(1, Math.ceil(refused.waitMs / 1000))),
        hot: true,
      });
    else if (refused.reason === "long")
      setNote({ words: W.long(CHAT_MAX), hot: true });
  }, [refused]);

  const submit = () => {
    const result = social.say(text);
    if (result === "ok") {
      setText("");
      setNote(null);
      pinned.current = true;
    } else if (result === "slow") setNote({ words: W.slow(1), hot: true });
    else if (result === "long") setNote({ words: W.long(CHAT_MAX), hot: true });
  };
  const count = charCount(text);

  return (
    <div className="play-talk-col">
      {!narrow && <p className="play-caps play-dim flex-none pb-1">{W.talk}</p>}
      <ol
        ref={box}
        className="play-talk-lines play-scroll"
        role="log"
        aria-live="polite"
        aria-label={W.talk}
        onScroll={(event) => {
          const element = event.currentTarget;
          pinned.current =
            element.scrollHeight - element.scrollTop - element.clientHeight <
            24;
        }}
      >
        {lines.length === 0 && <li className="opacity-50">{W.empty}</li>}
        {lines.map((line) => (
          <li
            key={line.id}
            data-you={line.from !== null && line.from === social.you}
            data-spectator={line.spectator}
          >
            <span className="play-talk-who">{line.name}</span>
            {line.text}
          </li>
        ))}
      </ol>
      {!social.state.live ? (
        <p className="play-talk-note">{W.talkNotHere}</p>
      ) : (
        <form
          className="play-talk-say"
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          <input
            ref={field}
            className="play-talk-field"
            value={text}
            maxLength={CHAT_MAX * 2}
            onChange={(event) => setText(event.target.value)}
            onKeyDown={(event) => {
              // Keys typed here are words, not the table's shortcuts; Escape closes the talk.
              event.stopPropagation();
              if (event.key === "Escape")
                (event.currentTarget as HTMLInputElement).blur();
            }}
            placeholder={
              spectator ? W.placeholderSpectator : W.placeholderPlayer
            }
            aria-label={
              spectator ? W.placeholderSpectator : W.placeholderPlayer
            }
            autoComplete="off"
            enterKeyHint="send"
          />
          <button
            type="submit"
            className="play-act"
            data-main="true"
            disabled={!text.trim() || count > CHAT_MAX}
          >
            {W.say}
          </button>
        </form>
      )}
      <p
        className="play-talk-note"
        data-tone={note?.hot || count > CHAT_MAX ? "hot" : undefined}
        role="status"
      >
        {count > CHAT_MAX
          ? W.long(CHAT_MAX)
          : note
            ? note.words
            : spectator
              ? W.spectatorNote
              : count > CHAT_MAX - 40
                ? `${CHAT_MAX - count}`
                : ""}
      </p>
    </div>
  );
}

function People({
  social,
  seats,
  spectator,
  narrow,
}: {
  social: SocialHandle;
  seats: Seat[];
  spectator: boolean;
  narrow: boolean;
}) {
  const [copied, setCopied] = useState(false);
  const link = watchLink();
  const others = seats.filter((seat) => seat.id !== social.you);
  return (
    <div className={narrow ? "flex flex-col gap-1 pt-2" : "play-talk-people"}>
      {others.map((seat) => (
        <MuteRow
          key={seat.id}
          name={seat.name}
          seat={seat.id}
          muted={social.muted.includes(seat.id)}
          onToggle={social.toggleMute}
        />
      ))}
      {!spectator && (
        <span className="play-talk-person">
          <span>{W.hearSpectators}</span>
          <button
            type="button"
            className="play-act"
            aria-pressed={social.hearSpectators}
            onClick={() => social.setHearSpectators(!social.hearSpectators)}
          >
            {social.hearSpectators ? W.on : W.off}
          </button>
        </span>
      )}
      {narrow && (
        <p className="play-caps play-dim pt-2">
          {social.state.spectators.length > 0
            ? `${W.watching(social.state.spectators.length)}: ${social.state.spectators.join(", ")}`
            : W.nobodyWatching}
        </p>
      )}
      {!narrow && social.state.spectators.length > 0 && (
        <span className="play-talk-person play-dim">
          {social.state.spectators.join(", ")}
        </span>
      )}
      {link && (
        <button
          type="button"
          className="play-act"
          onClick={() => {
            void navigator.clipboard?.writeText(link).then(() => {
              setCopied(true);
              window.setTimeout(() => setCopied(false), 2200);
            });
          }}
        >
          {copied ? W.watchLinkCopied : W.watchLink}
        </button>
      )}
    </div>
  );
}

function MuteRow({
  name,
  seat,
  muted,
  onToggle,
}: {
  name: string;
  seat: SeatId;
  muted: boolean;
  onToggle: (seat: SeatId) => void;
}) {
  return (
    <span className="play-talk-person">
      <span className={muted ? "opacity-50" : undefined}>{name}</span>
      <button
        type="button"
        className="play-act"
        aria-pressed={muted}
        onClick={() => onToggle(seat)}
        aria-label={`${muted ? W.muted : W.mute} ${name}`}
      >
        {muted ? W.muted : W.mute}
      </button>
    </span>
  );
}
