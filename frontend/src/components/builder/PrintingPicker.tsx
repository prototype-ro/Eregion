"use client";

import Image from "next/image";
import { useEffect, useMemo, useState } from "react";
import { CustomArtSection } from "@/components/CustomArtSection";
import { Dialog } from "@/components/Dialog";
import { api, ApiError } from "@/lib/api";
import { formatPrice } from "@/lib/links";
import type { SortDirection } from "@/lib/groups";
import { PRINTING_SORTS, sortPrintings, type PrintingSort } from "@/lib/printings";
import type { CustomPrinting, DeckCardLine, Printing } from "@/lib/types";
import { SortDirectionButton } from "./SortDirectionButton";

const BATCH = 60;

interface Props {
  line: DeckCardLine | null;
  onClose: () => void;
  onChoose: (line: DeckCardLine, printing: Printing) => void;
  onChooseCustom: (line: DeckCardLine, art: CustomPrinting) => void;
}

/**
 * The art choices for a card, in two sections: the player's own custom art, and every paper printing
 * from Scryfall, newest first (in English where one exists, otherwise in its only language, as on
 * Scryfall). Picking one changes the art for that card in the deck. A basic land has hundreds of
 * printings, so they are shown a batch at a time.
 */
export function PrintingPicker({ line, onClose, onChoose, onChooseCustom }: Props) {
  const [printings, setPrintings] = useState<Printing[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [shown, setShown] = useState(BATCH);
  const [sort, setSort] = useState<PrintingSort>("released");
  const [direction, setDirection] = useState<SortDirection>("desc");
  const sorted = useMemo(() => (printings ? sortPrintings(printings, sort, direction) : null), [printings, sort, direction]);
  const cardId = line?.cardId ?? null;
  // An old printing in use further down the list stays in view, so "Current" is never hidden.
  const currentAt = sorted && line ? sorted.findIndex((printing) => printing.scryfallId === line.printingId) : -1;
  const visible = Math.max(shown, currentAt + 1);

  useEffect(() => {
    if (!cardId) return;
    let cancelled = false;
    setPrintings(null);
    setError(null);
    setShown(BATCH);
    api<Printing[]>(`/api/cards/${cardId}/printings`)
      .then((list) => {
        if (!cancelled) setPrintings(list);
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof ApiError ? err.message : "Could not load printings.");
      });
    return () => {
      cancelled = true;
    };
  }, [cardId]);

  return (
    <Dialog open={line !== null} onClose={onClose} label="Choose a printing" size="lg">
      {line && (
        <div>
          <h2 className="font-display text-[44px] leading-none">{line.name}</h2>

          <div className="mt-8">
            <CustomArtSection cardId={line.cardId} currentId={line.customPrintingId} onChoose={(art) => onChooseCustom(line, art)} />
          </div>

          <div className="mt-12 flex flex-wrap items-baseline justify-between gap-3 border-t border-line pt-8">
            <h3 className="text-[22px] font-medium tracking-[-0.02em]">Scryfall</h3>
            <div className="flex items-center gap-3">
              <p className="text-sm text-muted">{printings ? `${printings.length} printings` : "Loading printings"}</p>
              <select
                value={sort}
                aria-label="Sort printings by"
                onChange={(event) => {
                  const next = PRINTING_SORTS.find((option) => option.id === event.target.value)!;
                  setSort(next.id);
                  setDirection(next.direction);
                }}
                className="min-h-9 [@media(pointer:coarse)]:min-h-11 rounded-full border border-line bg-surface px-4 text-sm text-ink focus:border-ink focus:outline-none"
              >
                {PRINTING_SORTS.map((option) => (
                  <option key={option.id} value={option.id}>
                    {option.label}
                  </option>
                ))}
              </select>
              <SortDirectionButton direction={direction} onFlip={() => setDirection((d) => (d === "asc" ? "desc" : "asc"))} />
            </div>
          </div>

          {error && (
            <p role="alert" className="mt-6 rounded-2xl border border-danger-line bg-danger/10 px-4 py-3 text-sm text-ink">
              {error}
            </p>
          )}

          {printings && printings.length === 0 && <p className="mt-6 text-muted">No other printings were found for this card.</p>}

          {sorted && (
            <ul className="mt-5 grid grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-x-5 gap-y-7">
              {sorted.slice(0, visible).map((printing) => {
                const current = line.customPrintingId === null && printing.scryfallId === line.printingId;
                return (
                  <li key={printing.scryfallId}>
                    <button
                      type="button"
                      onClick={() => onChoose(line, printing)}
                      aria-pressed={current}
                      className={`group block w-full rounded-[12px] text-left ${current ? "outline-2 outline-offset-4 outline-accent-text" : ""}`}
                    >
                      <div className="relative aspect-[488/680] overflow-hidden rounded-[10px] bg-surface">
                        {printing.imageSmall && (
                          <Image src={printing.imageSmall} alt="" fill sizes="170px" className="object-cover transition-transform duration-300 group-hover:scale-[1.03]" />
                        )}
                      </div>
                      <p className="mt-2.5 truncate text-sm font-medium">{printing.setName || printing.setCode.toUpperCase()}</p>
                      <p className="mt-0.5 font-mono text-xs text-muted">
                        {printing.setCode.toUpperCase()} {printing.collectorNumber}
                        {printing.releasedAt ? `, ${printing.releasedAt.slice(0, 4)}` : ""}
                      </p>
                      <p className="mt-1 text-sm">
                        {formatPrice(printing.priceUsd)}
                        {current && <span className="ml-2 text-accent-text">Current</span>}
                      </p>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}

          {printings && printings.length > visible && (
            <div className="mt-8 flex justify-center">
              <button
                type="button"
                onClick={() => setShown(visible + BATCH)}
                className="pill min-h-9 [@media(pointer:coarse)]:min-h-11 rounded-full border border-line px-6 text-[13px] [@media(pointer:coarse)]:text-[15px] font-medium"
              >
                Show {Math.min(BATCH, printings.length - visible)} more of {printings.length - visible}
              </button>
            </div>
          )}

          <div className="mt-8 flex justify-end">
            <button type="button" onClick={onClose} className="pill min-h-9 [@media(pointer:coarse)]:min-h-11 rounded-full border border-ink px-6 text-[13px] [@media(pointer:coarse)]:text-[15px] font-medium">
              Close
            </button>
          </div>
        </div>
      )}
    </Dialog>
  );
}
