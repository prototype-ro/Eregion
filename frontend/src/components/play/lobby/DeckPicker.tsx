"use client";

import { t } from "@/lib/play/copy";
import Image from "next/image";
import Link from "next/link";
import { Dialog } from "@/components/Dialog";
import type { LobbyDeck } from "@/lib/play/lobby";
import { btn } from "@/lib/ui";

/** Choosing which of your decks sits in your seat. The name sits under the art, never on it. */
export function DeckPicker({
  open,
  decks,
  current,
  error,
  onPick,
  onClose,
}: {
  open: boolean;
  /** null while loading. */
  decks: LobbyDeck[] | null;
  current: string | null;
  error: string | null;
  onPick: (deck: LobbyDeck) => void;
  onClose: () => void;
}) {
  return (
    <Dialog open={open} onClose={onClose} label="Choose a deck" size="md">
      <div className="flex flex-col gap-6">
        <h2 className="font-display text-[44px] leading-none">{t("lobby.deck.choose")}</h2>
        {error && (
          <p role="alert" className="rounded-2xl border border-danger-line bg-danger/10 px-4 py-3 text-sm text-ink">
            {error}
          </p>
        )}
        {decks === null && !error && <p className="text-muted">Loading your decks...</p>}
        {decks !== null && decks.length === 0 && (
          <div className="flex flex-col items-start gap-4">
            <p className="text-muted">{t("lobby.deck.none")}</p>
            <Link href="/decks" className={btn.secondary}>
              {t("lobby.deck.build")}
            </Link>
          </div>
        )}
        {decks !== null && decks.length > 0 && (
          <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {decks.map((deck) => {
              const chosen = deck.id === current;
              return (
                <li key={deck.id}>
                  <button
                    type="button"
                    onClick={() => onPick(deck)}
                    aria-pressed={chosen}
                    className={`group flex w-full items-center gap-4 rounded-[20px] border p-2.5 pr-4 text-left outline-offset-2 transition-colors focus-visible:outline-2 focus-visible:outline-accent-text ${
                      chosen ? "border-accent-text bg-add-bg" : "border-line hover:border-[color-mix(in_srgb,var(--text)_30%,var(--bg))] hover:bg-surface"
                    }`}
                  >
                    <span className="relative block h-16 w-24 shrink-0 overflow-hidden rounded-[12px] bg-surface-2">
                      {deck.artUrls[0] && <Image src={deck.artUrls[0]} alt="" fill sizes="96px" className="art object-cover" style={{ objectPosition: "50% 30%" }} />}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[15px] font-semibold">{deck.name}</span>
                      <span className="block truncate text-[13px] text-muted">{deck.commanderName ?? "No commander"}</span>
                    </span>
                    {chosen && <span className="shrink-0 text-[13px] font-medium text-accent-text">Chosen</span>}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        <div className="flex justify-end">
          <button type="button" onClick={onClose} className={btn.large.quiet}>
            Close
          </button>
        </div>
      </div>
    </Dialog>
  );
}
