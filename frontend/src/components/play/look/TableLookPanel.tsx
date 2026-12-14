"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Dialog } from "@/components/Dialog";
import { farFromShape, LOOK_LIMIT, lookErrorText, looksClient, resolveLook, type Look, type LookChoice, type LookKind, type LookLibrary } from "@/lib/play/looks";
import { btn, field } from "@/lib/ui";
import { CardBack, MatThumb } from "./LookPreview";

export interface TableLookPanelProps {
  /** True for the in-browser fake, false for the real API. */
  mock: boolean;
  /** The deck in the player's seat, when there is one: its own choice can be set too. */
  deckId?: string | null;
  deckName?: string | null;
  /** Opened from a running table: changes show from the next game. */
  inGame?: boolean;
  onClose(): void;
  /** After every change that went through. */
  onChanged?(): void;
}

const KINDS: { kind: LookKind; title: string; one: string; none: string; noneHelp: string; idKey: "sleeveId" | "playmatId"; shape: string; grid: string }[] = [
  { kind: "sleeve", title: "Sleeves", one: "sleeve", none: "Eregion back", noneHelp: "No image", idKey: "sleeveId", shape: "5:7 portrait", grid: "grid-cols-2 sm:grid-cols-3 lg:grid-cols-5" },
  { kind: "playmat", title: "Playmats", one: "playmat", none: "Plain table", noneHelp: "No image", idKey: "playmatId", shape: "12:7 landscape", grid: "grid-cols-1 sm:grid-cols-2 lg:grid-cols-3" },
];

const toggle = (on: boolean) => `${btn.secondary} ${on ? "!border-accent-text !bg-add-bg !text-accent-text" : ""}`;

/** The name to give an upload when the player typed none: the file's own, without its extension. */
function nameFrom(file: File): string {
  const dot = file.name.lastIndexOf(".");
  return (dot > 0 ? file.name.slice(0, dot) : file.name).replace(/[_-]+/g, " ").trim().slice(0, 40) || "Untitled";
}

/**
 * The player's sleeves and playmats: upload, remove, and choose which the account uses by default and which the
 * seated deck uses. The preview on top is what the table will show for this deck.
 */
export function TableLookPanel({ mock, deckId = null, deckName = null, inGame = false, onClose, onChanged }: TableLookPanelProps) {
  const client = useMemo(() => looksClient(mock), [mock]);
  const [library, setLibrary] = useState<LookLibrary | null>(null);
  const [deck, setDeck] = useState<LookChoice>({ sleeveId: null, playmatId: null });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState<string | null>(null);
  const [names, setNames] = useState<Record<LookKind, string>>({ sleeve: "", playmat: "" });
  const files = useRef<Record<LookKind, HTMLInputElement | null>>({ sleeve: null, playmat: null });
  /** A word of advice after an upload that went through, such as a picture far from the shape it is shown in. */
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    // The library and the deck's own choice, each asked of the server: nothing is guessed from what the seat shows.
    const [next, choice] = await Promise.all([client.list(), deckId ? client.getDeckLook(deckId) : Promise.resolve<LookChoice>({ sleeveId: null, playmatId: null })]);
    setLibrary(next);
    setDeck(choice);
    return next;
  }, [client, deckId]);

  useEffect(() => {
    load().catch((err: unknown) => setError(lookErrorText(err)));
  }, [load]);

  /** Runs one change, reads the library again and tells whoever opened the panel. */
  async function act(work: () => Promise<unknown>, after?: (next: LookLibrary) => void) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await work();
      const next = await load();
      after?.(next);
      onChanged?.();
    } catch (err) {
      setError(lookErrorText(err));
    } finally {
      setBusy(false);
    }
  }

  const shown = library ? resolveLook(library, deckId ? deck : null) : { sleeve: null, playmat: null };

  return (
    <Dialog open onClose={onClose} label="Table look" size="lg">
      <div className="flex flex-col gap-8">
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <h2 className="font-display text-[44px] leading-none">Table look</h2>
            <p className="mt-2 max-w-[62ch] text-[15px] text-muted">
              Your card backs and your side of the table, as everyone at the table sees them.
              {inGame ? " Changes show from your next game." : ""}
            </p>
          </div>
          <button type="button" onClick={onClose} className={btn.secondary}>
            Close
          </button>
        </div>

        {error && (
          <p role="alert" className="rounded-2xl border border-danger-line bg-danger/10 px-4 py-3 text-sm text-ink">
            {error}
          </p>
        )}

        {notice && (
          <p role="status" className="rounded-2xl border border-line bg-surface px-4 py-3 text-sm text-ink">
            {notice}
          </p>
        )}

        {library === null && !error && <p className="text-muted">Loading your sleeves and playmats...</p>}
        {library === null && error && (
          <div>
            <button type="button" className={btn.secondary} onClick={() => (setError(null), void load().catch((err: unknown) => setError(lookErrorText(err))))}>
              Try again
            </button>
          </div>
        )}

        {library !== null && (
          <>
            <section aria-label="Preview" className="flex flex-col gap-3 sm:flex-row sm:items-center sm:gap-6">
              <MatThumb playmat={shown.playmat?.image ?? null} sleeve={shown.sleeve?.image ?? null} className="w-full sm:w-[min(460px,52%)] sm:flex-none" />
              <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-[15px]">
                <dt className="text-muted">Showing for</dt>
                <dd className="min-w-0 break-words font-semibold">{deckId ? (deckName ?? "Your deck") : "Every deck without its own choice"}</dd>
                <dt className="text-muted">Sleeve</dt>
                <dd className="min-w-0 break-words">{shown.sleeve?.label ?? "Eregion back"}</dd>
                <dt className="text-muted">Playmat</dt>
                <dd className="min-w-0 break-words">{shown.playmat?.label ?? "Plain table"}</dd>
              </dl>
            </section>

            {KINDS.map(({ kind, title, one, none, idKey, shape, grid }) => {
              const images = library.looks.filter((look) => look.kind === kind);
              const full = library.looks.length >= LOOK_LIMIT;
              const defaultId = kind === "sleeve" ? library.defaultSleeveId : library.defaultPlaymatId;
              const deckChoice = deck[idKey];
              const setDefault = (id: string | null) => act(() => client.setDefaults({ [idKey]: id }));
              const setForDeck = (id: string | null) => act(() => client.setDeckLook(deckId as string, { [idKey]: id }));
              const tiles: (Look | null)[] = [null, ...images];
              return (
                <section key={kind} aria-labelledby={`look-${kind}`} className="flex flex-col gap-4">
                  <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-1">
                    <h3 id={`look-${kind}`} className="text-[20px] leading-tight font-semibold">
                      {title}
                    </h3>
                    <p className="text-[13px] text-muted">
                      {images.length === 0 ? `You have no ${one}s yet.` : `${images.length} in your library.`} Best shape: {shape}. Other shapes are cropped, never stretched.
                      {full ? ` You have ${LOOK_LIMIT} images, the most an account keeps: remove one to upload another.` : ""}
                    </p>
                  </div>

                  <ul className={`grid gap-3 ${grid}`}>
                    {tiles.map((look) => {
                      const id = look?.id ?? null;
                      const isDefault = defaultId === id;
                      const isDeck = deckChoice === id;
                      const name = look?.label ?? none;
                      return (
                        <li key={id ?? "none"} className={`flex flex-col gap-2.5 rounded-[20px] border p-2.5 ${(deckId ? (isDeck && id !== null) || (deckChoice === null && isDefault) : isDefault) ? "border-accent-text" : "border-line"}`}>
                          {kind === "sleeve" ? (
                            <CardBack sleeve={look?.image ?? null} className="mx-auto w-[min(100%,150px)]" label={name} />
                          ) : (
                            <MatThumb playmat={look?.image ?? null} sleeve={null} card={false} className="w-full" label={name} />
                          )}
                          <p className="min-w-0 truncate px-1 text-[13px] font-semibold" title={name}>
                            {name}
                          </p>
                          <div className="flex flex-wrap gap-1.5">
                            <button type="button" disabled={busy || (isDefault && id === null)} aria-pressed={isDefault} className={toggle(isDefault)} onClick={() => void setDefault(isDefault ? null : id)}>
                              {id === null ? "No default" : "Account default"}
                            </button>
                            {deckId && (
                              <button type="button" disabled={busy || (isDeck && id === null)} aria-pressed={isDeck} className={toggle(isDeck)} onClick={() => void setForDeck(isDeck ? null : id)} title={deckName ?? undefined}>
                                {id === null ? "Deck uses default" : "This deck"}
                              </button>
                            )}
                          </div>
                          {look &&
                            (removing === look.id ? (
                              <div className="flex flex-wrap gap-1.5">
                                <button type="button" disabled={busy} className={btn.dangerSolid} onClick={() => void act(() => client.remove(look.id), () => setRemoving(null))}>
                                  Yes, remove
                                </button>
                                <button type="button" disabled={busy} className={btn.quiet} onClick={() => setRemoving(null)}>
                                  Keep
                                </button>
                              </div>
                            ) : (
                              <button type="button" disabled={busy} className={`${btn.quiet} self-start`} onClick={() => setRemoving(look.id)}>
                                Remove
                              </button>
                            ))}
                        </li>
                      );
                    })}
                  </ul>

                  <div className="flex flex-wrap items-center gap-2">
                    <label className="min-w-0 flex-1 basis-56">
                      <span className="sr-only">Name for the new {one}</span>
                      <input
                        type="text"
                        maxLength={40}
                        value={names[kind]}
                        onChange={(event) => setNames((current) => ({ ...current, [kind]: event.target.value }))}
                        placeholder={`Name for a new ${one} (optional)`}
                        className={field.md}
                      />
                    </label>
                    <input
                      ref={(element) => {
                        files.current[kind] = element;
                      }}
                      type="file"
                      accept="image/*"
                      className="sr-only"
                      tabIndex={-1}
                      aria-label={`Image file for a new ${one}`}
                      onChange={(event) => {
                        const file = event.target.files?.[0];
                        event.target.value = "";
                        if (!file) return;
                        let made: Look | null = null;
                        void act(
                          async () => {
                            made = await client.upload(kind, names[kind].trim() || nameFrom(file), file);
                          },
                          (next) => {
                            setNames((current) => ({ ...current, [kind]: "" }));
                            // The server names the new look; one that does not is the newest of its kind.
                            const added = made ?? next.looks.filter((look) => look.kind === kind).sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
                            if (added && farFromShape(kind, added.width, added.height)) {
                              setNotice(`"${added.label}" is ${added.width} by ${added.height}, far from ${shape}. It is kept as it is, and the table will cut it to fit. For the whole picture, upload one closer to that shape.`);
                            }
                          },
                        );
                      }}
                    />
                    <button type="button" disabled={busy || full} className={btn.primary} onClick={() => files.current[kind]?.click()}>
                      {busy ? "Working..." : `Upload a ${one}`}
                    </button>
                  </div>
                </section>
              );
            })}

            {deckId === null && <p className="text-[13px] text-muted">Pick a deck in your seat to give that deck its own sleeve and playmat.</p>}
          </>
        )}
      </div>
    </Dialog>
  );
}

export { CardBack, MatThumb } from "./LookPreview";
