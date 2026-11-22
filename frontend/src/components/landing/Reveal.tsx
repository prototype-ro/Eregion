"use client";

import { useEffect, useRef, useState } from "react";

/**
 * Lets the parts of a section rise into place the first time it scrolls into view (CSS in landing.css: .reveal). Without
 * motion, or before the page's script runs, everything simply shows.
 */
export function Reveal({ children }: { children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<"idle" | "waiting" | "in">("idle");
  useEffect(() => {
    const el = ref.current;
    if (!el || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    setState("waiting");
    const watch = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          setState("in");
          watch.disconnect();
        }
      },
      { rootMargin: "0px 0px -15% 0px" },
    );
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  return (
    <div ref={ref} className={state === "idle" ? undefined : `reveal${state === "in" ? " in" : ""}`}>
      {children}
    </div>
  );
}
