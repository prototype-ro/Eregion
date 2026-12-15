
/** Eregion's own card back: black, a hairline frame and the ring. No words, and not the Magic back. */
function DefaultBack() {
  return (
    <svg viewBox="0 0 250 350" className="absolute inset-0 size-full" aria-hidden="true">
      <rect width="250" height="350" fill="#0d1113" />
      <rect x="14" y="14" width="222" height="322" rx="10" fill="none" stroke="#5db1cf" strokeOpacity="0.55" strokeWidth="1.5" />
      <rect x="24" y="24" width="202" height="302" rx="6" fill="none" stroke="#5db1cf" strokeOpacity="0.2" strokeWidth="1" />
      <circle cx="125" cy="175" r="46" fill="none" stroke="#5db1cf" strokeWidth="5" />
      <circle cx="125" cy="175" r="60" fill="none" stroke="#5db1cf" strokeOpacity="0.35" strokeWidth="1.5" />
      <circle cx="125" cy="175" r="7" fill="#5db1cf" />
    </svg>
  );
}

/**
 * A card back at card proportion (5:7). The player's sleeve covers it, cropped and never stretched; without one it is
 * Eregion's own back. Size it with `className` (a width is enough).
 */
export function CardBack({ sleeve, className = "", label }: { sleeve: string | null; className?: string; label?: string }) {
  return (
    <span
      role="img"
      aria-label={label ?? (sleeve ? "Card back" : "Eregion card back")}
      className={`relative block aspect-[5/7] overflow-hidden rounded-[6%/4.3%] bg-[#0d1113] shadow-[0_0_0_1px_rgba(255,255,255,0.14),0_6px_18px_rgba(0,0,0,0.55)] ${className}`}
    >
      {sleeve ? <img src={sleeve} alt="" className="absolute inset-0 size-full object-cover" draggable={false} /> : <DefaultBack />}
    </span>
  );
}

/**
 * A playmat at its proportion (12:7) with a card back lying on it, as a seat looks on the table: the mat darkened a
 * little so the card stands out. Without a playmat it is the plain dark table. Nothing is written on the image.
 */
export function MatThumb({ playmat, sleeve, className = "", card = true, label }: { playmat: string | null; sleeve: string | null; className?: string; card?: boolean; label?: string }) {
  return (
    <span
      role="img"
      aria-label={label ?? `${playmat ? "Playmat" : "Plain table"} with ${sleeve ? "a custom card back" : "the Eregion card back"}`}
      className={`relative block aspect-[12/7] overflow-hidden rounded-[10px] border border-line bg-[#0a0d0f] ${className}`}
    >
      {playmat ? (
        <>
          <img src={playmat} alt="" className="absolute inset-0 size-full object-cover" draggable={false} />
          <span className="absolute inset-0 bg-[radial-gradient(ellipse_at_center,rgba(0,0,0,0.5)_0%,rgba(0,0,0,0.22)_55%,rgba(0,0,0,0.5)_100%)]" />
        </>
      ) : (
        <span className="absolute inset-0 bg-[radial-gradient(ellipse_at_50%_40%,#10212a_0%,#0a0d0f_70%)]" />
      )}
      {card && <CardBack sleeve={sleeve} className="absolute top-1/2 left-1/2 w-[23%] -translate-x-1/2 -translate-y-1/2 -rotate-6" />}
    </span>
  );
}
