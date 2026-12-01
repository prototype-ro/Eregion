"use client";

import { useState } from "react";
import { ManaCost } from "@/components/Mana";
import { backImage } from "@/lib/cardFace";
import { formatPrice } from "@/lib/links";
import type { DeckCardLine } from "@/lib/types";
import { CardFaces, TurnOverButton } from "./CardFaces";
import { GameChangerNote } from "./GameChangerBadge";

export function CardPreview({ line, showCollection }: { line: DeckCardLine | null; showCollection: boolean }) {
  if (!line) {
    return (
      <div className="flex aspect-[5/7] items-center justify-center rounded-[18px] border border-line bg-surface p-6 text-center text-[15px] leading-snug text-muted">
        Hover a card to see it here.
      </div>
    );
  }
  // A new card, or new art for it, starts face up.
  return <Preview key={`${line.cardId}|${line.imageNormal}`} line={line} showCollection={showCollection} />;
}

function Preview({ line, showCollection }: { line: DeckCardLine; showCollection: boolean }) {
  const [flipped, setFlipped] = useState(false);
  const back = backImage(line.imageNormal, line.hasBackFace);
  return (
    <div className="flex flex-col gap-4">
      {line.imageNormal ? (
        <div className="flex flex-col gap-3">
          <div className="relative aspect-[488/680] overflow-hidden rounded-[18px] bg-surface">
            <CardFaces front={line.imageNormal} back={back} flipped={flipped} alt={`${line.name} card image`} sizes="300px" />
          </div>
          {back && <TurnOverButton flipped={flipped} onTurn={() => setFlipped((turned) => !turned)} className="self-start" />}
        </div>
      ) : (
        <div className="flex aspect-[5/7] items-center justify-center rounded-[18px] border border-line bg-surface p-6 text-center text-muted">
          No image for this card.
        </div>
      )}
      <div>
        <p className="font-display text-[35px] leading-none">{line.name}</p>
        <p className="mt-2 font-mono text-[13px] text-muted">
          {line.typeLine}
          {line.manaCost && (
            <>
              , <ManaCost cost={line.manaCost} className="text-[17px]" />
            </>
          )}
        </p>
        <p className="mt-3 text-[28px] leading-none font-medium tracking-[-0.03em]">{formatPrice(line.priceUsd)}</p>
        <p className="mt-2 font-mono text-xs text-muted">
          {line.setCode.toUpperCase()} {line.collectorNumber}
          {line.rarity ? `, ${line.rarity}` : ""}
        </p>
        {line.gameChanger && <GameChangerNote className="mt-2.5" />}
        {line.role && (
          <p className="mt-2.5 text-sm text-muted">
            <span className="text-ink">{line.role}</span>
            {line.roleSource === "regex" && <span title="Guessed from the rules text, not tagged by the community"> (guess)</span>}
            {line.secondaryRoles.length > 0 && <>, also {line.secondaryRoles.join(", ")}</>}
          </p>
        )}
        {showCollection && (
          <p className={`mt-2.5 text-sm ${line.owned >= line.quantity ? "text-muted" : "text-add-text"}`}>
            {line.owned >= line.quantity
              ? `In your collection (${line.owned})`
              : line.owned > 0
                ? `You own ${line.owned} of ${line.quantity}`
                : "Not in your collection"}
          </p>
        )}
      </div>
    </div>
  );
}
