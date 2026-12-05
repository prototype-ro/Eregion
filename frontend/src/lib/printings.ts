import type { SortDirection } from "./groups";
import type { Printing } from "./types";

/** How the printing picker orders a card's printings. */
export type PrintingSort = "released" | "set" | "price";

export const PRINTING_SORTS: Array<{ id: PrintingSort; label: string; direction: SortDirection }> = [
  { id: "released", label: "Release date", direction: "desc" },
  { id: "set", label: "Set", direction: "asc" },
  { id: "price", label: "Price", direction: "desc" },
];

const byNumber = (a: Printing, b: Printing) => a.collectorNumber.localeCompare(b.collectorNumber, undefined, { numeric: true });

/**
 * The printings in the chosen order. Printings without a price or a release date go last whichever way the
 * order runs; ties fall back to the collector number.
 */
export function sortPrintings(list: Printing[], sort: PrintingSort, direction: SortDirection): Printing[] {
  const dir = direction === "asc" ? 1 : -1;
  return [...list].sort((a, b) => {
    if (sort === "price") {
      if (a.priceUsd === null || b.priceUsd === null) return (a.priceUsd === null ? 1 : 0) - (b.priceUsd === null ? 1 : 0) || byNumber(a, b);
      return dir * (a.priceUsd - b.priceUsd) || byNumber(a, b);
    }
    if (sort === "set") return dir * (a.setName || a.setCode).localeCompare(b.setName || b.setCode) || byNumber(a, b);
    if (!a.releasedAt || !b.releasedAt) return (a.releasedAt ? 0 : 1) - (b.releasedAt ? 0 : 1) || byNumber(a, b);
    return dir * a.releasedAt.localeCompare(b.releasedAt) || byNumber(a, b);
  });
}
