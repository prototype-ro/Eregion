"use client";

import { ArrowsClockwise } from "@phosphor-icons/react";
import Image from "next/image";
import { btn, stdIcon } from "@/lib/ui";

interface FacesProps {
  front: string;
  /** The back face's picture, or null for a card with one face, which then shows just the front. */
  back: string | null;
  flipped: boolean;
  sizes: string;
  /** Describes the front; the back gets the same words plus "back face". Empty for tiles, whose button names the card. */
  alt?: string;
  imageClassName?: string;
}

/**
 * A card picture that can turn over. The two faces sit back to back and the pair turns around its upright axis, so it
 * reads as a real card being flipped; with reduced motion the face simply changes. Fills its positioned, rounded parent.
 */
export function CardFaces({ front, back, flipped, sizes, alt = "", imageClassName = "" }: FacesProps) {
  const image = `object-cover ${imageClassName}`;
  if (!back) return <Image src={front} alt={alt} fill sizes={sizes} className={image} />;
  // Every layer repeats the parent's rounding: Safari does not clip a turning layer to a rounded parent.
  const face = "absolute inset-0 overflow-hidden rounded-[inherit] [backface-visibility:hidden] [-webkit-backface-visibility:hidden]";
  return (
    <div className="absolute inset-0 rounded-[inherit] [perspective:1600px]">
      <div
        className={`relative h-full w-full rounded-[inherit] transition-transform duration-[650ms] ease-[cubic-bezier(0.3,0.7,0.2,1)] [transform-style:preserve-3d] motion-reduce:transition-none ${
          flipped ? "[transform:rotateY(180deg)]" : ""
        }`}
      >
        <div className={face} aria-hidden={flipped || undefined}>
          <Image src={front} alt={flipped ? "" : alt} fill sizes={sizes} className={image} />
        </div>
        <div className={`${face} [transform:rotateY(180deg)]`} aria-hidden={!flipped || undefined}>
          <Image src={back} alt={flipped && alt ? `${alt}, back face` : ""} fill sizes={sizes} className={image} />
        </div>
      </div>
    </div>
  );
}

/** "Turn over", under a big card picture: the preview and the card peek. */
export function TurnOverButton({ flipped, onTurn, className = "" }: { flipped: boolean; onTurn: () => void; className?: string }) {
  return (
    <button type="button" onClick={onTurn} aria-pressed={flipped} className={`${btn.secondary} inline-flex items-center gap-2 rounded-full ${className}`}>
      <ArrowsClockwise size={16} aria-hidden />
      Turn over
    </button>
  );
}

/**
 * The round turn-over button on a card tile, over the right edge of the art and clear of the name and the cost. It
 * sits beside the tile's own button, never inside it, so turning a card does not also select or open it.
 */
export function TurnOverIcon({ name, flipped, onTurn, className = "" }: { name: string; flipped: boolean; onTurn: () => void; className?: string }) {
  return (
    <button
      type="button"
      aria-label={flipped ? `Show the front of ${name}` : `Turn ${name} over`}
      title="Turn over"
      onClick={(event) => {
        event.stopPropagation();
        onTurn();
      }}
      className={`${stdIcon("md", "glass")} shrink-0 text-ink ${className}`}
    >
      <ArrowsClockwise size={18} weight="bold" aria-hidden className={`transition-transform duration-500 motion-reduce:transition-none ${flipped ? "rotate-180" : ""}`} />
    </button>
  );
}
