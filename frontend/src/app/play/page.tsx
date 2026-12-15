"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { Nav } from "@/components/Nav";
import { ApiError } from "@/lib/api";
import { loginUrl } from "@/lib/auth";
import { t } from "@/lib/play/copy";
import { lobbyErrorText } from "@/lib/play/lobbyCopy";
import { isLobbyMock, lobbyClient, lobbyPath, MAX_SEATS, MIN_SEATS, parseInvite, type Lobby, type LobbyFormat } from "@/lib/play/lobby";
import { btn, field, literalInput, STD_TAG } from "@/lib/ui";

const FORMATS: { value: LobbyFormat; label: string; note: string }[] = [
  { value: "commander", label: t("hub.start.format.commander"), note: t("hub.start.format.commanderHint") },
  { value: "freeform", label: t("hub.start.format.freeform"), note: t("hub.start.format.freeformHint") },
];
const SEAT_CHOICES = Array.from({ length: MAX_SEATS - MIN_SEATS + 1 }, (_, i) => MIN_SEATS + i);

/** One of a row of pills where exactly one is chosen. */
function choice(on: boolean): string {
  return `inline-flex min-h-9 items-center justify-center rounded-full border px-4 text-[13px] font-medium outline-offset-2 transition-colors focus-visible:outline-2 focus-visible:outline-accent-text [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:text-[15px] ${
    on ? "border-accent-text bg-add-bg text-accent-text" : "border-line text-muted hover:border-[color-mix(in_srgb,var(--text)_30%,var(--bg))] hover:text-ink"
  }`;
}

function Hub() {
  const router = useRouter();
  const mock = isLobbyMock(useSearchParams());
  const client = useMemo(() => lobbyClient(mock), [mock]);

  const [lobbies, setLobbies] = useState<Lobby[] | null>(null);
  const [listError, setListError] = useState<string | null>(null);

  const [name, setName] = useState("");
  const [format, setFormat] = useState<LobbyFormat>("commander");
  const [maxSeats, setMaxSeats] = useState(4);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  const [invite, setInvite] = useState("");
  const [joinError, setJoinError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setLobbies(await client.mine());
      setListError(null);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        router.replace(loginUrl());
        return;
      }
      setLobbies([]);
      setListError(err instanceof ApiError ? lobbyErrorText(err.status, err.message, "load") : t("lobby.error.network"));
    }
  }, [client, router]);

  useEffect(() => {
    void load();
    // A lobby opened or closed in another tab shows when the player comes back to this one.
    const refresh = () => {
      if (document.visibilityState === "visible") void load();
    };
    document.addEventListener("visibilitychange", refresh);
    return () => document.removeEventListener("visibilitychange", refresh);
  }, [load]);

  // The table is named after its host until they say otherwise.
  useEffect(() => {
    let alive = true;
    void client.me().then((me) => {
      if (alive && me) setName((current) => current || `${me.displayName}'s table`);
    });
    return () => {
      alive = false;
    };
  }, [client]);

  async function create() {
    setCreating(true);
    setCreateError(null);
    try {
      const lobby = await client.create({ name: name.trim(), format, maxSeats });
      router.push(lobbyPath(lobby.code, mock));
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        router.replace(loginUrl());
        return;
      }
      setCreateError(err instanceof ApiError ? (err.fields?.name ?? err.fields?.maxSeats ?? lobbyErrorText(err.status, err.message)) : t("lobby.error.network"));
      setCreating(false);
    }
  }

  function join() {
    const code = parseInvite(invite);
    if (!code) {
      setJoinError("That does not look like an invite. Paste the link or the 8 character code.");
      return;
    }
    router.push(lobbyPath(code, mock));
  }

  return (
    <div className="shell">
      <Nav active="play" />

      <main id="main" tabIndex={-1} className="pb-24">
        <h1 className="pt-16 pb-4 font-display text-[clamp(72px,13vw,200px)] leading-[0.9]">Play</h1>
        <p className="max-w-[60ch] pb-10 text-[17px] text-muted">
          {t("hub.intro")}{" "}
          <Link href="/play/help" className="text-accent-text underline-offset-4 hover:underline">
            {t("help.title")}
          </Link>
        </p>

        {mock && (
          <p className="mb-8">
            <span className={STD_TAG.plain}>Practice lobby: kept in this browser only, nothing reaches the server</span>
          </p>
        )}

        <div className="grid gap-5 lg:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
          <form
            className="flex flex-col gap-7 rounded-card border border-line p-6 sm:p-8"
            onSubmit={(event) => {
              event.preventDefault();
              void create();
            }}
          >
            <h2 className="font-display text-[44px] leading-none">{t("hub.start.title")}</h2>

            <div className="flex flex-col gap-2">
              <label htmlFor="lobby-name" className="text-sm text-muted">
                {t("hub.start.name.label")}
              </label>
              <input id="lobby-name" value={name} onChange={(event) => setName(event.target.value)} maxLength={60} required className={field.lg} {...literalInput} />
            </div>

            <fieldset className="flex flex-col gap-2">
              <legend className="mb-2 text-sm text-muted">{t("hub.start.format.label")}</legend>
              <div className="flex flex-wrap gap-2">
                {FORMATS.map((option) => (
                  <button key={option.value} type="button" aria-pressed={format === option.value} onClick={() => setFormat(option.value)} className={choice(format === option.value)}>
                    {option.label}
                  </button>
                ))}
              </div>
              <p className="text-[13px] text-muted">{FORMATS.find((option) => option.value === format)?.note}</p>
            </fieldset>

            <fieldset className="flex flex-col gap-2">
              <legend className="mb-2 text-sm text-muted">{t("hub.start.seats.label")}</legend>
              <div className="flex flex-wrap gap-2">
                {SEAT_CHOICES.map((count) => (
                  <button
                    key={count}
                    type="button"
                    aria-pressed={maxSeats === count}
                    aria-label={`${count} seats`}
                    onClick={() => setMaxSeats(count)}
                    className={`${choice(maxSeats === count)} min-w-9 px-0 font-mono [@media(pointer:coarse)]:min-w-11`}
                  >
                    {count}
                  </button>
                ))}
              </div>
              <p className="text-[13px] text-muted">{t("hub.start.seats.hint")}</p>
            </fieldset>

            {createError && (
              <p role="alert" className="rounded-2xl border border-danger-line bg-danger/10 px-4 py-3 text-sm text-ink">
                {createError}
              </p>
            )}

            <div>
              <button type="submit" disabled={creating || name.trim() === ""} className={btn.large.primary}>
                {creating ? "Opening..." : t("hub.start.submit")}
              </button>
            </div>
          </form>

          <form
            className="flex flex-col gap-7 self-start rounded-card border border-line p-6 sm:p-8"
            onSubmit={(event) => {
              event.preventDefault();
              join();
            }}
          >
            <h2 className="font-display text-[44px] leading-none">{t("hub.join.title")}</h2>
            <div className="flex flex-col gap-2">
              <label htmlFor="lobby-code" className="text-sm text-muted">
                {t("hub.join.label")}
              </label>
              <input
                id="lobby-code"
                value={invite}
                onChange={(event) => {
                  setInvite(event.target.value);
                  setJoinError(null);
                }}
                placeholder="ABCD2345"
                className={`${field.lg} font-mono tracking-[0.12em]`}
                {...literalInput}
              />
            </div>
            {joinError && (
              <p role="alert" className="rounded-2xl border border-danger-line bg-danger/10 px-4 py-3 text-sm text-ink">
                {joinError}
              </p>
            )}
            <div>
              <button type="submit" disabled={invite.trim() === ""} className={btn.large.secondary}>
                {t("hub.join.submit")}
              </button>
            </div>
          </form>
        </div>

        <section className="mt-16" aria-labelledby="open-lobbies">
          <h2 id="open-lobbies" className="pb-6 font-display text-[44px] leading-none">
            {t("hub.yours.title")}
          </h2>
          {listError && (
            <p role="alert" className="mb-4 max-w-[70ch] rounded-2xl border border-danger-line bg-danger/10 px-4 py-3 text-sm text-ink">
              {listError}
            </p>
          )}
          {lobbies === null && <p className="text-muted">Loading...</p>}
          {lobbies !== null && lobbies.length === 0 && !listError && <p className="text-muted">{t("hub.yours.empty")}</p>}
          {lobbies !== null && lobbies.length > 0 && (
            <ul className="flex flex-col border-t border-line">
              {lobbies.map((lobby) => {
                const ready = lobby.seats.filter((seat) => seat.ready).length;
                return (
                  <li key={lobby.code} className="border-b border-line">
                    <Link href={lobbyPath(lobby.code, mock)} className="group flex flex-wrap items-center gap-x-6 gap-y-2 py-5 outline-offset-4 focus-visible:outline-2 focus-visible:outline-accent-text">
                      <span className="min-w-0 flex-1 basis-56">
                        <span className="block truncate text-[20px] font-semibold group-hover:text-accent-text">{lobby.name}</span>
                        <span className="mt-0.5 block text-[13px] text-muted">
                          {t(lobby.format === "commander" ? "hub.start.format.commander" : "hub.start.format.freeform")}
                          {lobby.seats.some((seat) => seat.you && seat.userId === lobby.hostUserId) ? ", you host" : ""}
                        </span>
                      </span>
                      <span className="font-mono text-[15px] tracking-[0.14em] text-muted">{lobby.code}</span>
                      <span className="font-mono text-[15px] text-ink">
                        {lobby.seats.length}/{lobby.maxSeats} <span className="text-muted">seated</span>
                      </span>
                      {lobby.status === "started" ? (
                        <span className={STD_TAG.accent}>{t("hub.yours.resume")}</span>
                      ) : (
                        <span className="font-mono text-[15px] text-ink">
                          {ready}/{lobby.seats.length} <span className="text-muted">ready</span>
                        </span>
                      )}
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </main>
    </div>
  );
}

export default function PlayPage() {
  return (
    <Suspense fallback={null}>
      <Hub />
    </Suspense>
  );
}
