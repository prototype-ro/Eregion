"use client";

import { ArrowUp } from "@phosphor-icons/react";

/** Back to the top of the page; smooth unless the reader asked for less motion. */
export function BackToTop() {
  return (
    <button
      type="button"
      onClick={() => window.scrollTo({ top: 0, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" })}
      className="inline-flex min-h-9 items-center gap-2 rounded-full border border-line px-5 text-sm font-medium text-ink transition-colors hover:border-[color-mix(in_srgb,var(--text)_40%,transparent)] [@media(pointer:coarse)]:min-h-11"
    >
      <ArrowUp size={15} aria-hidden />
      Back to top
    </button>
  );
}
