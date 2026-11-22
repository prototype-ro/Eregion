"use client";

import Link from "next/link";
import { useState } from "react";

export interface SharedDeck {
  id: string;
  name: string;
  commanderName: string | null;
  artUrl: string | null;
  versionNumber: number;
  bracket?: number | null;
}

/** Public decks as strips of commander art; the one under the pointer or in focus opens up in colour. */
export function SharedDecks({ decks }: { decks: SharedDeck[] }) {
  const [open, setOpen] = useState(decks[0]?.id ?? null);
  if (decks.length === 0) return null;
  return (
    <section className="sec shared" aria-labelledby="shared-title">
      <h2 id="shared-title" className="title">
        Learn from shared decks
      </h2>
      <p className="lede">Public decks keep their whole history, so you can see how other players got where they are.</p>
      <div className="strips">
        {decks.map((deck) => (
          <Link
            key={deck.id}
            href={`/explore/${deck.id}`}
            className={`strip${open === deck.id ? " on" : ""}`}
            onPointerEnter={() => setOpen(deck.id)}
            onFocus={() => setOpen(deck.id)}
          >
            <div className="art" style={deck.artUrl ? { backgroundImage: `url('${deck.artUrl}')` } : undefined} />
            <div className="info">
              <b>{deck.name}</b>
              <span>{deck.commanderName}</span>
              <span className="font-mono">
                v{deck.versionNumber}
                {deck.bracket ? ` · Bracket ${deck.bracket}` : ""}
              </span>
            </div>
          </Link>
        ))}
      </div>
      <div className="shared-foot">
        <Link href="/explore" className="pill inline-flex min-h-11 items-center whitespace-nowrap rounded-full border border-ink px-7 text-base font-medium">
          Browse shared decks
        </Link>
      </div>
    </section>
  );
}
