/**
 * Marks a card on Wizards' Game Changers list. Those cards limit a deck's bracket: brackets 1 and 2 allow none,
 * bracket 3 allows three. Reads "GC" on screen and "Game Changer" to a screen reader.
 */
export function GameChangerBadge({ className = "" }: { className?: string }) {
  return (
    <span
      title="Game Changer: brackets 1 and 2 allow none, bracket 3 allows three"
      className={`inline-flex shrink-0 items-center rounded-full border border-accent-text/60 bg-bg px-2 py-0.5 font-mono text-[11px] leading-none font-bold text-accent-text ${className}`}
    >
      <span aria-hidden="true">GC</span>
      <span className="sr-only">Game Changer</span>
    </span>
  );
}

/** One line for the card preview and peek. */
export function GameChangerNote({ className = "" }: { className?: string }) {
  return (
    <p className={`flex items-start gap-2 text-sm text-muted ${className}`}>
      <GameChangerBadge className="mt-0.5" />
      <span>Game Changer. Brackets 1 and 2 allow none, bracket 3 allows three.</span>
    </p>
  );
}
